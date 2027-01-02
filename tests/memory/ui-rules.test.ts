// 介面自動檢查：置中又有字距的字不能偏、系統介面的毛玻璃只用共用變數；淺色玻璃不能比以前難讀
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

type Rule = "偏心" | "玻璃" | "被吃掉" | "擠排" | "按鈕大小" | "返回鍵" | "彈窗" | "粗細" | "重做元件" | "折早";
type Found = Record<Rule, { line: number; selector: string }[]>;
const rules = createRequire(import.meta.url)("../../scripts/qa/ui-rules.cjs") as {
  crowdedRows(text: string): unknown[]; resizedButtonClass(text: string): unknown[]; ownBackIcon(text: string): unknown[]; remade(text: string): unknown[]; scanText(text: string, file?: string): Found; scanAll(): Record<Rule, Record<string, unknown[]>>;
  compare(now: Record<string, Record<string, unknown[]>>, allowed: Record<string, Record<string, number>>): { more: string[]; less: string[] }; LIST_FILE: string;
};
const off = (css: string) => rules.scanText(css).偏心.length;
const glass = (css: string, file = "styles/settings.css") => rules.scanText(css, file).玻璃.length;

test("沒有清單以外的；改掉舊的要把清單收小（node scripts/qa/ui-rules.cjs --shrink）", () => {
  const { more, less } = rules.compare(rules.scanAll(), JSON.parse(readFileSync(rules.LIST_FILE, "utf8")));
  assert.deepEqual(more, []);
  assert.deepEqual(less, []);
});

test("置中的字有字距沒補回來，偏超過 0.5px 就抓到；補過的、很小的、不置中的放行", () => {
  assert.equal(off(".a { text-align: center; font-size: 13px; letter-spacing: .1em; }"), 1);
  assert.equal(off(".a { display: flex; justify-content: center; font: 400 calc(var(--type-title) * 1)/1.4 serif; letter-spacing: .08em; }"), 1);
  assert.equal(off(".p { .a { text-align: center; letter-spacing: 2px; } }"), 1);
  assert.equal(off(".a { text-align: center; letter-spacing: .1em; text-indent: .1em; }"), 0);
  assert.equal(off(".a { text-align: center; letter-spacing: .1em; padding-inline-start: .1em; }"), 0);
  assert.equal(off(".a { text-align: center; padding: 0 18px; padding-inline-start: calc(18px + .1em); letter-spacing: .1em; }"), 0);
  assert.equal(off(".a { text-align: center; letter-spacing: .1em; text-indent: 0; }"), 1);
  assert.equal(off(".a { text-align: center; font-size: 13px; letter-spacing: .04em; }"), 0);
  assert.equal(off(".a { letter-spacing: .2em; } .b { text-align: center; }"), 0);
});

test("系統介面自己寫 blur() 就抓到；共用變數、none、其他 App 放行", () => {
  assert.equal(glass(".a { backdrop-filter: blur(12px); }"), 1);
  assert.equal(glass(".a { backdrop-filter: var(--mist-lift); }"), 0);
  assert.equal(glass(".a { backdrop-filter: var(--x, blur(3px)) !important; }"), 0);
  assert.equal(glass(".a { backdrop-filter: none; }"), 0);
  assert.equal(glass(".a { backdrop-filter: blur(12px); }", "styles/letters.css"), 0);
});

test("淺色玻璃：後面的天空多暗，都不會比以前那組暗，深字才不會變難讀", () => {
  const css = readFileSync("styles/tokens.css", "utf8");
  const token = (name: string) => { const [, r, g, b, a] = new RegExp(`${name}: rgb\\((\\d+) (\\d+) (\\d+) / (\\d+)%\\)`).exec(css)!; return { ink: [r, g, b].map(Number), a: Number(a) / 100 }; };
  const over = (ink: number[], a: number, sky: number[]) => ink.map((v, i) => v * a + sky[i] * (1 - a));
  const light = (rgb: number[]) => { const [r, g, b] = rgb.map(v => (v / 255 <= .04045 ? v / 255 / 12.92 : ((v / 255 + .055) / 1.055) ** 2.4)); return .2126 * r + .7152 * g + .0722 * b; };
  const thin = token("--mist-glass"), thick = token("--mist-sheet"), panel = token("--mist-panel");
  // 天空圖（dusk-sky、sky、sky-character）裡最暗的山到最亮的雲
  for (const sky of [[18, 28, 52], [27, 33, 52], [90, 100, 135], [150, 170, 205], [225, 200, 190], [235, 230, 235]]) {
    assert.ok(light(over(thin.ink, thin.a, sky)) >= light(over([204, 218, 241], .7, sky)) - .002, `卡片 ${sky}`);
  }
  assert.ok(thin.a < panel.a && panel.a < thick.a, "薄、中、厚");
  assert.ok(thick.a < .88, "彈窗比以前少蓋一點白");
  assert.match(css, /@supports not \(\(backdrop-filter[^{]+\{\s*:root \{ --mist-panel: rgb\(214 226 246 \/ 88%\); --mist-sheet: rgb\(214 226 246 \/ 88%\); \}/);
});

test("有開關的那一列：連開關最多三顆，刪除不跟開關擺一起", () => {
  const row = (...buttons: string[]) => rules.crowdedRows(["<div>", ...buttons.map(b => `  <button>${b}</button>`), "  <Toggle checked />", "</div>"].join("\n")).length;
  assert.equal(row("<More />", "<Pick />"), 0);
  assert.equal(row("<Plus />", "<Pick />", "<Sort />"), 1);
  assert.equal(row("<Trash2 size={14} />"), 1);
});

test("共用的「⋯」也算一顆；開關後面還有按鈕要抓到", () => {
  const rows = (...lines: string[]) => rules.crowdedRows(["<div>", ...lines.map(line => `  ${line}`), "</div>"].join("\n")).length;
  assert.equal(rows("<RowMenu title={x} />", "<button><Pick /></button>", "<Toggle checked />"), 0);
  assert.equal(rows("<RowMenu title={x} />", "<button><Pick /></button>", "<button><Sort /></button>", "<Toggle checked />"), 1);
  assert.equal(rows("<Toggle checked />", "<RowMenu title={x} />"), 1);
});

test("小按鈕按得到的範圍只寫一份，而且撐到 44", () => {
  const css = readFileSync("styles/components.css", "utf8"), tap = css.slice(css.indexOf("── 按得到的範圍 ──"));
  assert.match(readFileSync("styles/tokens.css", "utf8"), /--tap: 44px;/);
  assert.match(tap, /::after \{ content: ""; position: absolute; inset: min\(0px, calc\(\(100% - var\(--tap\)\) \/ 2\)\); \}/);
  for (const name of ["ui-toggle", "settings-pill", "modal-header-btn", "ui-link-btn"]) {
    assert.ok(tap.includes(`.${name}`), name);
    for (const file of ["styles/components.css", "styles/settings.css", "styles/home-glass.css"]) assert.doesNotMatch(readFileSync(file, "utf8").replace(tap, ""), new RegExp(`^\\s*\\.${name}::after`, "m"), `${file} 又寫了一份 ${name}`);
  }
  assert.match(tap, /\.ui-row-menu \{[^}]*width: var\(--tap\); height: var\(--tap\)/);
  assert.match(readFileSync("components/ui/row-menu.tsx", "utf8"), /className="ui-row-menu"/);
});

test("共用按鈕只有兩種高度、一種字級：頁面改大小要抓到，換顏色字體放行", () => {
  const css = (text: string) => rules.scanText(text).按鈕大小.length;
  assert.equal(css(".x .ui-btn { min-height: 38px; }"), 1);
  assert.equal(css(".x .settings-pill { font-size: calc(var(--type-note) * var(--app-text-scale, 1)); }"), 1);
  assert.equal(css(".x .ui-btn { min-height: var(--btn-small); border-radius: 99px; font: 400 calc(var(--text-button) * var(--app-text-scale, 1))/1.4 var(--y); }"), 0);
  assert.equal(css(".x button:not(.ui-btn) { min-height: 38px; }"), 0);
  const tsx = (name: string) => rules.resizedButtonClass(`<button className="${name}">`).length;
  assert.equal(tsx("ui-btn ui-btn-outline py-1 px-3 ts-12"), 1);
  assert.equal(tsx("ui-btn ui-btn-primary min-h-11"), 1);
  assert.equal(tsx("ui-btn ui-btn-small ui-btn-outline w-full mt-2"), 0);
});

test("返回鍵都用同一個圖示：頁面自己放箭頭、自己改大小要抓到", () => {
  const own = (icon: string, label = "返回") => rules.ownBackIcon(`<button type="button" aria-label="${label}" onClick={() => close()}>${icon}</button>`).length;
  assert.equal(own("<ChevronLeft size={24} />"), 1);
  assert.equal(own("<BackIcon />"), 0);
  assert.equal(own("<ChevronLeft size={24} />", "上一頁桌面"), 0);
  const css = (text: string) => rules.scanText(text).返回鍵.length;
  assert.equal(css(".x .ui-back-icon { width: 34px; }"), 1);
  assert.equal(css(".x svg:not(.ui-back-icon) { width: 34px; }"), 0);
  assert.deepEqual(rules.scanAll().返回鍵, {});
});

test("彈窗的留白和標題大小只有一份：頁面再改要抓到，換圓角顏色放行", () => {
  const css = (text: string) => rules.scanText(text).彈窗.length;
  assert.equal(css(".x .modal-dialog { padding: 26px 22px; }"), 1);
  assert.equal(css(".x .modal-dialog .modal-title { font-size: calc(18px * var(--app-text-scale, 1)); }"), 1);
  assert.equal(css(".x .modal-footer { gap: 16px; }"), 1);
  assert.equal(css(".x .modal-dialog { border-radius: 6px; padding: var(--dialog-pad); }"), 0);
  assert.equal(css(":is(.modal-dialog, .y) .chip { padding: 2px 10px; }"), 0);
  assert.deepEqual(rules.scanAll().彈窗, {});
});

test("已經有的開關和設定列不能自己再做一個，系統畫面的粗細跟著使用者調的", () => {
  assert.equal(rules.remade('<button\n  role="switch"\n/>').length, 1);
  const row = (open: string) => rules.remade(`${open}\n  <span>名稱</span>\n  <Toggle checked={on} onChange={set} />\n</div>\n<p />`).length;
  assert.equal(row('<div className="menu-item">'), 1);
  assert.equal(row('<div className="menu-item" style={{ flexDirection: "column" }}>'), 0);
  assert.equal(rules.remade('<SettingRow label="名稱" checked={on} onChange={set} />').length, 0);
  assert.equal(rules.remade('<div className="menu-item">\n  <span>名稱</span>\n</div>\n<Toggle />').length, 0);
  const weight = (text: string) => rules.scanText(text, "styles/settings.css").粗細.length;
  assert.equal(weight(".x { font-weight: 600; }"), 1);
  assert.equal(weight(".x { font-weight: var(--float-weight, 400); }"), 0);
  assert.deepEqual(rules.scanAll().粗細, {});
});

test("設定列右邊的狀態字用有樣式的那一種：沒有樣式的 class 會照瀏覽器預設變很大", () => {
  const row = readFileSync("components/ui/setting-row.tsx", "utf8"), css = readFileSync("styles/components.css", "utf8") + readFileSync("styles/home-glass.css", "utf8");
  const names = [...row.matchAll(/<span className="([\w-]+)">\{(?:label|desc|value)\}/g)].map(hit => hit[1]);
  assert.equal(names.length, 3);
  for (const name of names) assert.ok(new RegExp(`\\.${name}[^{}]*\\{[^}]*font`).test(css), name);
});

test("刪工具套件前說清楚會一起刪掉幾個子工具", () => {
  assert.match(readFileSync("components/settings/toolbox-settings.tsx", "utf8"), /裡面的 \$\{deletingChildren\} 個子工具會一起刪掉/);
});

test("translate／scale 寫在 transform 前面會被打包刪掉：抓到；放後面、只寫一種的放行", () => {
  const gone = (css: string) => rules.scanText(css).被吃掉.length;
  assert.equal(gone(".a::after { left: 50%; translate: -50%; transform: scaleX(0); }"), 1);
  assert.equal(gone(".a:active { scale: .97; transform: none; }"), 1);
  assert.equal(gone(".a:active { transform: none; scale: .97; }"), 0);
  assert.equal(gone(".a { translate: 0 -50%; transition: transform .2s; }"), 0);
});

test("text-wrap: pretty 會讓 iPhone 的中文每行提早換行，擋下", () => {
  assert.equal(rules.scanText(".a { line-height: 1.6; text-wrap: pretty; }").折早.length, 1);
  assert.equal(rules.scanText(".p { & li { text-wrap: pretty } }").折早.length, 1);
  assert.equal(rules.scanText(".a { text-wrap: wrap pretty; }").折早.length, 1);
  assert.equal(rules.scanText(".a { text-wrap-style: pretty; }").折早.length, 1);
  assert.equal(rules.scanText(".a { text-wrap: balance; }").折早.length, 0);
  assert.equal(rules.scanText(".a { text-wrap: wrap balance; text-wrap-style: stable; }").折早.length, 0);
});

test("設定頁標題下面：停在最上面淡出帶 19px，捲起來拉長到 36px，不墊底板", () => {
  const css = readFileSync("styles/home-glass.css", "utf8");
  assert.match(css, /@property --hg-fade \{[^}]*initial-value: 19px/);
  assert.match(css, /@keyframes hg-head-fade \{ to \{ --hg-fade: 36px; \} \}/);
  const body = /\.page-shell > \.page-body:not\(:has\([^{]+\{([^}]*)\}/.exec(css)![1];
  assert.match(body, /mask-image: linear-gradient\(transparent var\(--hg-top\)[^;]*#000 calc\(var\(--hg-top\) \+ var\(--hg-fade\)\)\)/);
  assert.doesNotMatch(body, /animation/, "動畫不能寫在 @supports 外面，舊瀏覽器會停在 36px");
  assert.match(css, /@supports \(animation-timeline: scroll\(\)\) \{[^{}]*\{\s*animation: hg-head-fade linear both;\s*animation-timeline: scroll\(self\);/);
});

test("每個角色那列的天數欄不受 34% 上限：「天」不會掉到下一行", () => {
  assert.match(readFileSync("styles/auto-api.css", "utf8"), /\.auto-api-person \.settings-row-status \{ max-width: none; overflow: visible; \}/);
});
