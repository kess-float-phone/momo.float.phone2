// 驗收程式自己的考試：先拿故意做壞的畫面，證明每一條規則真的會擋；再拿正常的，證明不會亂擋。
// 用跟正式驗收同一份 in-page.js、hands.cjs、flows.cjs，在真的瀏覽器裡跑。node scripts/qa/ui/self-test.cjs
const fs = require("node:fs"), path = require("node:path");
const ink = fs.readFileSync(path.join(__dirname, "in-page.js"), "utf8"), FLOWS = require("./flows.cjs"), { compareSchemes, compareRoles, HIDE_INK, inkShots } = require("./ui-audit.cjs");
const CSS = `*{box-sizing:border-box}body{margin:0;font:15px/1.4 sans-serif;color:#222;background:#fff}button{font:inherit;border:0;background:none;padding:0}
  .row{display:flex;align-items:center;width:350px;margin:80px auto 0;min-height:44px;border-radius:22px;background:#eee;padding:0 14px}.row>b{flex:1;font-weight:400}
  .modal-footer{display:flex;gap:10px;margin:80px 20px}.modal-footer button{flex:1;height:44px;background:#eee}.tag{display:inline-block;margin:80px 20px;font-size:11px;padding:0 6px;border-radius:9px}
  .card{width:350px;margin:80px auto 0;padding:16px;border-radius:20px;background:#eee}.line{display:flex;align-items:center;min-height:44px}.line>b{flex:1;font-weight:400}
  [role=switch]{width:48px;height:44px;background:#9ab}.cover{position:fixed;inset:0;background:rgb(0 0 0/10%)}`;
const sw = (key, { dead, forget } = {}) => `<div class="row"><b>${key}</b><button role="switch" aria-label="${key}" data-k="${key}" ${dead ? "data-dead" : ""} ${forget ? "data-forget" : ""}></button></div>`;
const LIVE = `<script>for(const b of document.querySelectorAll('[role=switch]')){b.setAttribute('aria-checked',sessionStorage[b.dataset.k]||'false');b.onclick=()=>{if('dead' in b.dataset)return;const v=b.getAttribute('aria-checked')==='true'?'false':'true';b.setAttribute('aria-checked',v);if(!('forget' in b.dataset))sessionStorage[b.dataset.k]=v}}<\/script>`;
const LINES = ["第一列", "第二列", "第四列"].map(t => `<div class="line"><b>${t}</b><button>改</button></div>`);
const room = pad => `<div class="chat-room-wrapper chat-viewport" data-portal style="position:fixed;inset:0;display:flex;flex-direction:column"><header class="page-header" style="position:absolute;inset:0 0 auto;height:92px;background:#ddd">標題</header><div class="page-body" style="flex:1;overflow:auto;padding-top:${pad}px"><span>今天</span><p style="height:1500px">往下</p></div></div>`;
const BOXES = off => ["名字", "網址", "密碼", "備註"].map((t, i) => `<div class="line"><b>${t}</b><input style="width:80px;margin-right:${i === 2 ? off : 0}px"></div>`).join("");
const ball = (state, side) => `<button class="float-ball" aria-label="開啟快捷操作" ${state} style="position:fixed;top:300px;${side};width:44px;height:44px;border-radius:22px;background:#888"></button>`;
const RULES = [
  ["第一則被標題列切到", room(84), room(112)],
  ["左右留白不一", `<div class="row" style="padding:0 2px 0 24px"><b>未分組</b><button style="width:20px;height:20px;background:#888"></button></div>`, `<div class="row"><b>未分組</b><button style="width:20px;height:20px;background:#888"></button></div>`],
  ["左右留白不一", `<div class="row"><b>貼邊</b><button style="width:20px;height:20px;background:#888;margin-right:-13px"></button></div>`, `<div class="row" style="padding:4px"><button style="flex:1;height:36px;background:#fff">表情雨</button><button style="flex:1;height:36px">全螢幕特效</button></div>`],
  ["同一行字不齊", `<div class="row"><span>未分組</span><span style="font-size:11px;position:relative;top:3px">17 本</span></div>`, `<div class="row"><span>未分組</span><span style="font-size:11px">17 本</span></div>`],
  ["同一行字不齊", `<div class="row"><span>晨間快報</span><span style="position:relative;top:4px">週五</span></div>`, `<div class="row" style="transform:skewY(3.3deg)"><span>晨間快報</span><i style="flex:1"></i><span>週五</span></div>`],
  ["卡片上下留白不一", `<div class="card" style="padding:12px 16px 34px"><div>晚安</div><div>早點睡</div></div>`, `<div class="card"><div>晚安</div><div>早點睡</div></div>`],
  ["卡片上下留白不一", `<div class="card" style="padding:12px 16px 34px"><div style="display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden">${"他把杯子放回桌上，停了一下。".repeat(9)}</div></div>`, `<div class="card"><div style="display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden">${"他把杯子放回桌上，停了一下。".repeat(9)}</div></div>`], // 只留兩行、收成「…」的字
  ["貼到卡片邊", `<div class="card" style="padding:16px 0 16px 18px"><div class="line"><b>自動整理</b><button>開</button></div></div>`, `<div class="card"><div class="line"><b>自動整理</b><button>開</button></div></div>`],
  ["貼到卡片邊", `<div class="card" style="padding:16px 0 16px 18px"><div style="overflow:hidden;white-space:nowrap;text-overflow:ellipsis">${"很長的名字".repeat(9)}</div></div>`, `<div class="card"><div style="overflow:hidden;white-space:nowrap;text-overflow:ellipsis;margin-right:9px">${"很長的名字".repeat(5)}</div></div>`],
  ["同卡左緣不齊", `<div class="card">${LINES[0]}${LINES[1]}<div class="line" style="padding-left:6px"><b>第三列</b><button>改</button></div>${LINES[2]}</div>`, `<div class="card">${LINES.join("")}</div>`],
  ["同卡右緣不齊", `<div class="card">${BOXES(7)}</div>`, `<div class="card">${BOXES(0)}</div>`],
  ["左右留白不一", `<div class="row" style="padding:0 18px 0 10px"><button style="flex:1;text-align:left">未分組</button><button style="width:44px;height:44px;display:grid;place-items:center"><svg width="17" height="17" viewBox="0 0 24 24" stroke="#000" stroke-width="2"><path d="M4 6h16M4 18h16"/></svg></button></div>`, `<div class="row" style="padding:0 0 0 10px"><button style="flex:1;text-align:left">未分組</button><button style="width:44px;height:44px;display:grid;place-items:center"><svg width="17" height="17" viewBox="0 0 24 24" stroke="#000" stroke-width="2"><path d="M4 6h16M4 18h16"/></svg></button></div>`],
  ["左右留白不一", `<div class="row" style="background:none;box-shadow:inset 0 0 0 1px #999;padding:0 2px 0 20px"><b>續寫</b><button style="width:20px;height:20px;background:#888"></button></div>`, `<div class="row" style="background:none;border-radius:0;box-shadow:0 -.5px color-mix(in srgb,#333 38%,transparent);padding:0 0 0 9px"><b>續寫</b><button style="width:60px;height:26px;background:#888"></button></div>`],
  // 按得到的範圍可以偏一邊，但連起來要滿 44：往左下讓到 44 可以，只讓到 36 不行
  ["點按不到44", `<button style="position:relative;margin:200px 0 0 150px;width:22px;height:22px;background:#888"><i style="position:absolute;inset:0 0 -14px -14px"></i></button>`, `<button style="position:relative;margin:200px 0 0 150px;width:22px;height:22px;background:#888"><i style="position:absolute;inset:0 0 -22px -22px"></i></button>`],
  // 懸浮球只有閒置貼邊那一個狀態能露半顆在外面
  ["超出畫面", ball("", "right:-22px"), ball('data-tucked="right"', "right:-22px")],
  ["超出畫面", ball('data-tucked="right"', "right:-34px"), ball('data-tucked="left"', "left:-22px")],
  ["超出畫面", ball('data-tucked="left"', "right:-22px"), ball("", "right:12px")],
  ["超出畫面", `<button data-tucked="right" style="position:fixed;top:200px;right:-22px;width:44px;height:44px">開</button>`, `<button style="position:fixed;top:200px;right:0;width:44px;height:44px">開</button>`],
  ["彈窗按鈕順序", `<div class="modal-footer"><button class="ui-btn-danger">刪除</button><button>取消</button></div>`, `<div class="modal-footer"><button>取消</button><button class="ui-btn-danger">刪除</button></div>`],
  ["清單裡同一顆按鈕重複", `<div class="settings-inner"><div class="menu-group">${["甲", "乙", "丙"].map(t => `<div class="line"><b>${t}</b><button class="ui-btn" style="width:90px;height:44px">去設定</button></div>`).join("")}</div></div>`, `<div class="settings-inner"><div class="menu-group">${["甲", "乙", "丙"].map(t => `<div class="line"><b>${t}</b><button class="error-settings-link" style="width:60px;height:44px">去設定</button></div>`).join("")}</div></div>`],
  ["清單裡同一顆按鈕重複", `<div class="settings-inner"><div class="menu-group"><div class="auto-api-detail">${["甲", "乙"].map(t => `<div class="line"><b>${t}</b><button class="ui-btn" style="width:90px;height:44px">去設定</button></div>`).join("")}</div></div></div>`, `<div class="settings-inner"><div class="menu-group"><div class="auto-api-detail"><div class="line"><b>甲</b><button class="ui-btn" style="width:90px;height:44px">去設定</button></div></div><div class="auto-api-detail"><div class="line"><b>乙</b><button class="ui-btn" style="width:90px;height:44px">去設定</button></div></div></div></div>`],
  ["亮色小標籤", `<span class="tag" style="background:#f0a020">群主</span><span class="tag" style="background:#4f9cf0">管理員</span>`, `<span class="tag" style="background:rgb(236 244 255/22%)">群主</span><span class="tag" style="background:#f0a020">3</span>`],
];
// ── 混搭字型：明體、黑體、數字字型本來就混著用；拿錯中文那一套才擋。用正式的 tokens.css、art-fonts.css ──
const STYLE = file => fs.readFileSync(path.join(__dirname, "..", "..", "..", "styles", file), "utf8").replace(/@import[^;]+;/g, "");
const LOCAL = ["Float Serif Light TC", "Float Serif TC", "Float Sans Light TC", "Float Sans TC", "我的字"].map(n => `@font-face{font-family:"${n}";src:local("Arial")}`).join("");
const DIGITS = '"Float Art Digits Light", "Float Art Digits"';
const FONT_CSS = () => `${STYLE("tokens.css")}${STYLE("art-fonts.css")}${LOCAL}
  :root{--float-serif:serif;--float-sans:sans-serif;--float-heading:serif;--float-body:sans-serif}
  .menu-label{font-family:var(--float-art-serif);font-size:var(--text-row);line-height:var(--text-row-line);letter-spacing:var(--text-row-track);font-weight:var(--float-weight,400)}
  .menu-desc{font-family:var(--float-art-sans-light);font-size:var(--text-hint);line-height:var(--text-hint-line);letter-spacing:var(--text-hint-track);font-weight:var(--float-weight,400)}
  input,select{font-family:var(--float-art-sans-light);font-size:13px;letter-spacing:0;width:80px;height:30px;border:1px solid #999;border-radius:10px;padding:0}`;
const ITEMS = (label = "", desc = "", field = "") => `<div><span class="menu-label" style='${label}'>聊天背景 3 張</span><br><span class="menu-desc" style='${desc}'>最近 5 張圖片</span><br><input class="num-field" value="3" style='${field}'></div>`;
const shell = (inner, attrs = "", style = "") => `<div class="phone-shell" ${attrs} style='${style}'>${inner}</div>`;
const portal = (inner, attrs = "", style = "") => `<div class="phone-shell" ${attrs}></div><div class="chat-room-wrapper" data-portal style='${style}'><div class="room-sheet">${inner}</div></div>`;
const OWN_FONT = '--app-font-family:"我的字"';
const BOLD = "<style>:root{--float-weight:700}</style>"; // 使用者調粗時，整頁的 --float-weight 一起變
async function main() {
  const { chromium, devices } = require("playwright"), browser = await chromium.launch(process.env.UI_AUDIT_CHROME ? { executablePath: process.env.UI_AUDIT_CHROME } : {}), wrong = [];
  const check = (ok, text) => { console.log(`${ok ? "✔" : "✖"} ${text}`); if (!ok) wrong.push(text); };
  try {
    const context = await browser.newContext({ ...devices["iPhone 13"] }), page = await context.newPage(); let html = "";
    await context.addInitScript(ink);
    await context.route("http://self.test/", route => route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><meta name="viewport" content="width=device-width"><style>${CSS}</style>${html}${LIVE}` }));
    const show = async body => { html = body; await page.goto("http://self.test/"); }, said = async body => { await show(body); return (await page.evaluate(() => window.__ui.rules())).map(x => x.rule); };
    for (const [rule, bad, good] of RULES) { check((await said(bad)).includes(rule), `${rule}：壞的會擋`); check(!(await said(good)).includes(rule), `${rule}：正常的不擋`); }
    // 字型：量到的跟標準比（ui-audit.cjs 的 compareRoles），只看字型、字級、粗細
    const typed = async body => { await show(`<style>${FONT_CSS()}</style>${body}`); const row = { found: [], roles: (await page.evaluate(() => window.__ui.roles())).map(item => ({ ...item, combo: "390淺" })) }; compareRoles([row]); return { seen: row.roles.length, off: row.found.filter(hit => /字型|字級|粗細/.test(hit.value)).map(hit => `${hit.name} ${hit.value}`) }; };
    const passes = async (text, body) => { const got = await typed(body); check(got.seen === 3 && !got.off.length, `${text}${got.off.length ? `：${got.off.join("｜")}` : ""}`); };
    const blocks = async (text, body, want) => { const got = await typed(body); check(got.off.some(line => want.test(line)), text); };
    await passes("字型 1：明體＋黑體＋數字字型混搭，通過", shell(ITEMS()));
    await blocks("字型 2：數字字型一樣、後面的中文拿成黑體，擋下", shell(ITEMS('font-family:"Float Art Digits", "Float Sans TC"')), /清單主文字.*字型.*Float Sans TC/);
    await blocks("字型 2：數字那一層拿掉，擋下", shell(ITEMS('font-family:"Float Serif Light TC"')), /清單主文字.*字型/);
    await blocks("字型 3：說明拿成標題的明體，擋下", shell(ITEMS("", `font-family:${DIGITS}, "Float Serif TC"`)), /清單說明.*字型/);
    await blocks("字型 3：明體拿錯粗細那一套（數字字型一樣），擋下", shell(ITEMS('font-family:"Float Art Digits Light", "Float Serif TC"')), /清單主文字.*字型.*Float Serif TC/);
    await blocks("字型 3：字級錯，擋下", shell(ITEMS("font-size:19px")), /清單主文字.*字級/);
    await blocks("字型 3：字重錯，擋下", shell(ITEMS("font-weight:700")), /清單主文字.*粗細/);
    await passes("字型 4：自己上傳的字型，不誤判", shell(ITEMS(), 'data-custom-font="1"', OWN_FONT));
    await passes("字型 4：字體模式選明體，不誤判", shell(ITEMS(), 'data-type-mode="serif"'));
    await passes("字型 4：字體模式選黑體，不誤判", shell(ITEMS(), 'data-type-mode="sans"'));
    await passes("字型 4：字重選 700，不誤判", BOLD + shell(ITEMS(), 'data-font-weight="700"'));
    await blocks("字型 4：字重選 700，還停在 400 的字擋下", BOLD + shell(ITEMS("font-weight:400"), 'data-font-weight="700"'), /清單主文字.*粗細 400，該是 700/);
    await passes("字型 4：手機字體模式選明體，不誤判", portal(ITEMS(), 'data-type-mode="serif"'));
    await passes("字型 4：手機字體模式選黑體，不誤判", portal(ITEMS(), 'data-type-mode="sans"'));
    await passes("字型 4：手機字重選 700，不誤判", BOLD + portal(ITEMS(), 'data-font-weight="700"'));
    await blocks("字型 4：手機字重選 700，還停在 400 的字擋下", BOLD + portal(ITEMS("font-weight:400"), 'data-font-weight="700"'), /清單主文字.*粗細 400，該是 700/);
    await blocks("字型 6：數字框拿錯字，擋下", shell(ITEMS("", "", 'font-family:"Float Serif TC"')), /數字框.*字型 Float Serif TC/);
    await blocks("字型 6：下拉拿錯字，擋下", shell('<select style=\'font-family:"Float Serif TC"\'><option>預設</option></select>'), /下拉.*字型 Float Serif TC/);
    await blocks("字型 6：換了自己的字型，數字框還寫死別套，擋下", shell(ITEMS("", "", 'font-family:"Float Sans TC"'), 'data-custom-font="1"', OWN_FONT), /數字框.*字型 Float Sans TC，該是 我的字/);
    for (const [where, mount, digits] of [["桌機（.phone-shell 裡）", shell, "Float Art Digits Light"], ["手機（body 底下）", portal, "Float Art Digits"]]) {
      await passes(`字型 5：${where}正常混搭，通過`, mount(ITEMS()));
      await blocks(`字型 5：${where}數字字型一樣、中文拿錯，擋下`, mount(ITEMS(`font-family:"${digits}", "Float Sans TC"`)), /清單主文字.*字型.*Float Sans TC/);
      await passes(`字型 5：${where}自己的字型，不誤判`, mount(ITEMS(), 'data-custom-font="1"', OWN_FONT).replace('<div class="chat-room-wrapper"', `<style>body{${OWN_FONT};font-family:var(--app-font-family)}</style><div class="chat-room-wrapper"`));
    }
    // 聊天室在手機上的時間、系統訊息要跟桌機拿到同一套字
    for (const [where, attrs] of [["預設", ""], ["字體模式明體", 'data-type-mode="serif"']]) {
      const first = async body => { await show(`<style>${FONT_CSS()}</style>${body}`); return page.evaluate(() => getComputedStyle(document.querySelector(".chat-sys-msg")).getPropertyValue("--float-art-sans-light").replace(/\s/g, "").split(",").slice(0, 2).join()); };
      const line = '<div class="chat-sys-msg">昨天</div>', desk = await first(shell(`<div class="chat-room-wrapper">${line}</div>`, attrs)), phone = await first(`${shell("", attrs)}<div class="chat-room-wrapper" data-portal>${line}</div>`);
      check(Boolean(phone) && (attrs ? /SerifTC/.test(phone) && /SerifTC/.test(desk) : phone === desk), `聊天室系統訊息（${where}）：手機拿得到字型`);
    }
    // 換深淺色：同一頁、同一份資料，東西要待在原地
    const swap = async css => { await show(`<style>@media (prefers-color-scheme:dark){${css}}</style><div class="card">${LINES.join("")}</div>`); await page.emulateMedia({ colorScheme: "light" }); const light = await page.evaluate(() => window.__ui.geometry()); await page.emulateMedia({ colorScheme: "dark" }); const dark = await page.evaluate(() => window.__ui.geometry()); await page.emulateMedia({ colorScheme: "light" }); return compareSchemes(light, dark); };
    check((await swap(".card{padding:16px 16px 16px 24px}")).length > 0, "深淺排版不同：深色多空 8px，會擋");
    check((await swap(".line:nth-child(2) button{margin-right:5px}")).length === 1, "深淺排版不同：只有一顆按鈕移了，只報那一顆");
    const narrow = await swap(".card{width:auto;margin:80px 30px 0}"); check(narrow.length === 1 && /card/.test(narrow[0].at), "深淺排版不同：整張卡片變窄，只報那張卡片");
    check((await swap(".card{width:auto;margin:80px 30px 0}.line:nth-child(2) button{margin-right:5px}")).length === 2, "深淺排版不同：卡片變窄又有一顆按鈕移了，兩個都報");
    check((await swap(".card{background:#223;color:#eee}")).length === 0, "深淺排版不同：只換顏色，不擋");
    const u = require("./hands.cjs")(() => page, { open: async () => "", reload: async () => { await page.goto("http://self.test/"); } });
    const keep = async body => { await show(body); await page.evaluate(() => sessionStorage.clear()); await page.goto("http://self.test/"); try { await FLOWS.keeps("假的設定").run(u); return ""; } catch (error) { return error.message; } };
    check(await keep(sw("a") + sw("b")) === "", "開關：真的切換、重開還在，會過");
    check(/沒有切換/.test(await keep(sw("a") + sw("b", { dead: true }))), "開關：按了沒反應，會擋");
    check(/重開後變回去/.test(await keep(sw("a", { forget: true }) + sw("b"))), "開關：重開變回去，會擋");
    check(/點不到/.test(await keep(sw("a") + `<div class="cover"></div>`)), "開關：被蓋住點不到，會擋（直接 click() 會過）");
    await show(`<button style="margin:200px 40px;width:200px;height:44px" onclick="this.textContent='按到了'">完成</button><div class="cover"></div>`);
    check(await u.press("完成").then(() => false, () => true), "按鈕：被蓋住點不到，會擋");
    // 量對比：有過場的按鈕，藏字那張要是乾淨的底色
    await show(`<style>${HIDE_INK}</style><button style="margin:40px;width:120px;height:44px;background:#000;color:#fff;font-size:30px;transition:all 2s">████</button>`);
    const pixels = await inkShots(page, () => page.screenshot({ clip: { x: 40, y: 40, width: 120, height: 44 } }));
    const brightest = await page.evaluate(async list => Promise.all(list.map(async data => { const img = new Image(); img.src = `data:image/png;base64,${data}`; await img.decode(); const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; const g = c.getContext("2d"); g.drawImage(img, 0, 0); return Math.max(...g.getImageData(0, 0, c.width, c.height).data.filter((_, i) => i % 4 === 0)); })), pixels.map(p => p.toString("base64")));
    check(brightest[0] > 200 && brightest[1] < 10, "量對比：過場中的字不會混進底色");

  } finally { await browser.close(); }
  console.log(wrong.length ? `驗收程式有 ${wrong.length} 條沒考過` : "驗收程式自己的考試全過"); return wrong.length ? 1 : 0;
}
if (require.main === module) main().then(code => process.exit(code), error => { console.error(error); process.exit(1); });
module.exports = { main };
