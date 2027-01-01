// 驗收程式自己的考試：先拿故意做壞的畫面，證明每一條規則真的會擋；再拿正常的，證明不會亂擋。
// 用跟正式驗收同一份 in-page.js、hands.cjs、flows.cjs，在真的瀏覽器裡跑。node scripts/qa/ui/self-test.cjs
const fs = require("node:fs"), path = require("node:path");
const ink = fs.readFileSync(path.join(__dirname, "in-page.js"), "utf8"), FLOWS = require("./flows.cjs"), { compareSchemes } = require("./ui-audit.cjs");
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
  ["彈窗按鈕順序", `<div class="modal-footer"><button class="ui-btn-danger">刪除</button><button>取消</button></div>`, `<div class="modal-footer"><button>取消</button><button class="ui-btn-danger">刪除</button></div>`],
  ["亮色小標籤", `<span class="tag" style="background:#f0a020">群主</span><span class="tag" style="background:#4f9cf0">管理員</span>`, `<span class="tag" style="background:rgb(236 244 255/22%)">群主</span><span class="tag" style="background:#f0a020">3</span>`],
];
async function main() {
  const { chromium, devices } = require("playwright"), browser = await chromium.launch(process.env.UI_AUDIT_CHROME ? { executablePath: process.env.UI_AUDIT_CHROME } : {}), wrong = [];
  const check = (ok, text) => { console.log(`${ok ? "✔" : "✖"} ${text}`); if (!ok) wrong.push(text); };
  try {
    const context = await browser.newContext({ ...devices["iPhone 13"] }), page = await context.newPage(); let html = "";
    await context.addInitScript(ink);
    await context.route("http://self.test/", route => route.fulfill({ contentType: "text/html", body: `<!doctype html><meta name="viewport" content="width=device-width"><style>${CSS}</style>${html}${LIVE}` }));
    const show = async body => { html = body; await page.goto("http://self.test/"); }, said = async body => { await show(body); return (await page.evaluate(() => window.__ui.rules())).map(x => x.rule); };
    for (const [rule, bad, good] of RULES) { check((await said(bad)).includes(rule), `${rule}：壞的會擋`); check(!(await said(good)).includes(rule), `${rule}：正常的不擋`); }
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
  } finally { await browser.close(); }
  console.log(wrong.length ? `驗收程式有 ${wrong.length} 條沒考過` : "驗收程式自己的考試全過"); return wrong.length ? 1 : 0;
}
if (require.main === module) main().then(code => process.exit(code), error => { console.error(error); process.exit(1); });
module.exports = { main };
