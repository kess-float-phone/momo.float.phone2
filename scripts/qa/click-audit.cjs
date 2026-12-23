// scripts/qa/click-audit.cjs — 「點了沒反應」自動巡檢。每批上線前跑一次。
//
// 做法：手機尺寸（402×874）開本機 dev server，逐一打開每個內建 App（設定再往下一層進每個子頁），
// 把畫面上看得到、真的點得到（最上層）的按鈕、列、開關、卡片逐一點一下，比對點擊前後：
//   - 畫面文字、開關／選取狀態、輸入值、新出現的頁面或彈窗，有任何一樣變了才算「有反應」；
//   - 新出現的頁面／彈窗必須落在螢幕內（離線推送那次就是整頁掉到螢幕下方）。
// 會改資料或離開的按鈕（刪除、清除、重置、匯入、登出、外部連結、選檔）不點，列在報告的「略過」。
//
// 用法：
//   1. 準備種子頁：cp scripts/qa/seed-page.tsx app/qa-preview/page.tsx（跑完一定要刪掉 app/qa-preview）
//   2. NEXT_PUBLIC_SELF_HOSTED_MODE=1 npx next dev -p 3418
//   3. NODE_PATH=<有裝 playwright 的 node_modules> node scripts/qa/click-audit.cjs [appId ...]
//      不給 appId 就跑全部。只巡某個子頁：AUDIT_TRAIL="夏以晝預設"。報告寫到 output/click-audit.json，終端機只印有問題的。
// 只用假 API（127.0.0.1:9 由腳本攔截回「好。」），不打真模型、不花錢。

const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const BASE = process.env.AUDIT_BASE || "http://localhost:3418";
const VIEW = { width: 402, height: 874 };
const MAX_PER_PAGE = Number(process.env.AUDIT_MAX || 40);
const SETTLE_MS = 700;
// 同一種元素（標籤＋class）超過這麼多個，視為重複的格子（例如行事曆一次畫出前後一年的日期格），只抽前幾個看得到的
const GRID_GROUP = 20;
const GRID_SAMPLE = 4;

const APPS = [
  "chat", "diary", "music", "reading", "cocreate", "story", "game", "appmarket", "xiaohongshu", "checkphone",
  "dwelling", "shopping", "package", "hotnews", "threads", "realworld", "focus", "letters", "strategy", "ledger",
  "vocab", "interview_magazine", "vnmode", "mapmode", "moments", "group_chat", "realitybridge", "settings",
  "resources", "resource_hub", "qa", "mixology", "calendar", "characters", "theme",
];
// 這些 App 再往下一層，把第一層點開的子頁也巡一遍
const DEEP_APPS = new Set(["settings", "realworld"]);

const SKIP_TEXT = /刪除|清除|清空|重置|重設|恢復預設|還原|匯入|匯出|下載|登出|解除|移除|解除安裝|卸載|封鎖|拉黑|撤回|丟棄|放棄|結束這局|提前結束|離開|退出|叫醒|撥打|通話|視訊|上傳|選擇檔案|拍照|相簿|部署|同步|備份|分享|複製|發送|送出|傳送|生成|重新生成|重寫|偷看一場夢|開始|讓他選|幫我出題/;
const CLICKABLE = [
  "button", "[role=button]", "[role=switch]", "[role=tab]", "[role=radio]", "[role=checkbox]", "[role=menuitem]",
  "a[href]", "summary", "label:has(input[type=checkbox])", ".menu-item", ".app-card", "[onclick]",
].join(",");

async function dismiss(p) {
  // 只點最上層那顆（被公告蓋住的視窗「關閉」不算），公告可能疊好幾層
  for (let i = 0; i < 5; i++) {
    const hit = await p.evaluate(() => {
      const RE = /^(我知道了|知道了|關閉|稍後|略過|永不顯示)$/;
      for (const el of document.querySelectorAll("button,[role=button]")) {
        const name = (el.getAttribute("aria-label") || el.textContent || "").trim();
        if (!RE.test(name)) continue;
        // 只認彈窗裡的；App 自己標題列的「關閉」會把 App 關掉
        if (!el.closest('[role=dialog],[role=alertdialog],.modal-overlay,[data-ui=modal],[class*="dialog"],[class*="notice"]')) continue;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (top && (top === el || el.contains(top))) { el.click(); return true; }
      }
      return false;
    });
    if (!hit) break;
    await p.waitForTimeout(400);
  }
}

/** 在頁面裡列出看得到、點得到的元素（中心點最上層就是它或它的子孫） */
async function listClickables(p) {
  return p.evaluate(({ CLICKABLE, VIEW }) => {
    // 先清掉上一輪的編號：還掛著的 App（藏起來的那份）會留著舊號，按號找會找到它
    for (const old of document.querySelectorAll("[data-audit-idx]")) old.removeAttribute("data-audit-idx");
    const NATIVE = "button,a[href],summary,label,input,select,[role]";
    // 非原生元素（div.menu-item 等）只有游標是手指才算可點；只是外框的不算，也不擋住裡面的按鈕
    // 裡面已經有自己的按鈕／開關的列是外框：改點裡面的控制項（同 iOS：點開關列的文字不會切換）
    // 非原生元素看 React 有沒有掛 onClick（DOM 上看不到），只有游標是手指的外框不算
    const hasReactClick = el => Object.keys(el).some(k => k.startsWith("__reactProps$") && typeof el[k]?.onClick === "function");
    const isReal = el => el.matches(NATIVE) || el.hasAttribute("onclick") || (hasReactClick(el) && !el.querySelector("button,a[href],input,select,textarea,[role=switch],[role=button]"));
    const els = [...document.querySelectorAll(CLICKABLE)].filter(isReal);
    const set = new Set(els);
    const out = [];
    for (const el of els) {
      // 只取最外層可點元素，避免 menu-item 裡的 button 重複
      let outer = el.parentElement;
      while (outer && !set.has(outer)) outer = outer.parentElement;
      if (outer && !el.matches("[role=switch],input,select")) continue;
      // 已選取的分頁／選項再點一次本來就不會變
      if (el.matches("[aria-selected=true],[aria-checked=true][role=radio],[aria-pressed=true],[aria-current=page],[data-active]:not([data-active=false])")) continue;
      // 只用 class 標選取狀態的分頁（active／selected／current）也一樣
      if (/(^|\s|-)(active|selected|current)(\s|$)/.test(typeof el.className === "string" ? el.className : "")) continue;
      if (el.closest("[aria-hidden=true],[inert]")) continue;
      if (el.matches(":disabled,[aria-disabled=true]")) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0) continue;
      const text = (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40);
      out.push({
        idx: out.length,
        text,
        tag: el.tagName.toLowerCase(),
        cls: (el.getAttribute("class") || "").split(/\s+/).slice(0, 3).join("."),
        href: el.getAttribute("href") || "",
        target: el.getAttribute("target") || "",
        h: Math.round(r.height),
        top: Math.round(r.top),
        onTop: (() => { const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!t && (t === el || el.contains(t)); })(),
        offscreen: r.bottom < 0 || r.top > VIEW.height * 4 || r.right < 0 || r.left > VIEW.width * 4,
      });
      el.setAttribute("data-audit-idx", String(out.length - 1));
    }
    return out;
  }, { CLICKABLE, VIEW });
}

/** 點擊前後比對用的指紋 */
async function fingerprint(p) {
  return p.evaluate(() => {
    const vis = [...document.querySelectorAll("body *")].filter(el => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && el.children.length === 0;
    });
    const text = vis.map(el => el.textContent?.trim() || "").filter(Boolean).join("|").slice(0, 20000);
    const states = [...document.querySelectorAll("[aria-checked],[aria-pressed],[aria-selected],[aria-expanded],[aria-busy],input,select,textarea,details")]
      .map(el => `${el.getAttribute("aria-checked")}${el.getAttribute("aria-pressed")}${el.getAttribute("aria-selected")}${el.getAttribute("aria-expanded")}${el.getAttribute("aria-busy")}${el.value ?? ""}${el.checked ?? ""}${el.open ?? ""}`).join(",");
    // 只換樣式的分頁／圓點（class、data-active）也算有反應；行內樣式不算，會被動畫、拖曳位置干擾
    const looks = [...document.querySelectorAll("button,[role=tab],[role=button],a[href]")]
      .map(el => `${el.getAttribute("class") ?? ""}${el.getAttribute("data-active") ?? ""}${el.getAttribute("data-selected") ?? "-"}${el.disabled ? "D" : ""}${[...el.querySelectorAll("svg")].map(s => s.getAttribute("class") ?? "").join("")}`).join(",");
    const layers = document.querySelectorAll(".page-shell,[role=dialog],.modal-overlay,[data-ui=modal]").length;
    const titles = [...document.querySelectorAll(".page-title")].filter(el => el.getBoundingClientRect().width > 0).map(el => el.textContent?.trim()).join("|");
    return { text, states, looks, layers, titles, url: location.href };
  });
}

/** 新出現的頁面／彈窗有沒有落在螢幕外 */
async function offscreenLayers(p) {
  return p.evaluate(() => {
    const bad = [];
    for (const el of document.querySelectorAll(".page-shell,[role=dialog],.modal-overlay,[data-ui=modal]")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      if (r.top >= innerHeight - 8 || r.bottom <= 8 || r.left >= innerWidth - 8 || r.right <= 8) {
        bad.push(`${el.className || el.getAttribute("role")} top=${Math.round(r.top)}`);
      }
    }
    return bad;
  });
}

async function openApp(p, appId, trail) {
  // 先開另一個 App 再開回來，確保是全新掛載
  await p.evaluate((id) => window.dispatchEvent(new CustomEvent("open-app", { detail: { appId: id } })), appId === "letters" ? "focus" : "letters");
  await p.waitForTimeout(250);
  await p.evaluate((id) => window.dispatchEvent(new CustomEvent("open-app", { detail: { appId: id } })), appId);
  await p.waitForTimeout(1200);
  await dismiss(p);
  for (const step of trail) {
    let items = await listClickables(p);
    let hit = items.find(it => it.text === step) || items.find(it => it.text.startsWith(step)) || items.find(it => it.text.includes(step));
    // App 掛著沒卸載時會停在上次的子頁（例如現實世界的角色頁）：先按一次返回再找
    if (!hit && trail.indexOf(step) === 0) {
      await p.evaluate(() => {
        const btn = [...document.querySelectorAll(".page-back-btn")].find(b => b.getBoundingClientRect().width > 0);
        btn?.click();
      });
      await p.waitForTimeout(SETTLE_MS);
      items = await listClickables(p);
      hit = items.find(it => it.text === step) || items.find(it => it.text.startsWith(step)) || items.find(it => it.text.includes(step));
    }
    if (!hit) return false;
    await p.locator(`[data-audit-idx="${hit.idx}"]`).first().click({ timeout: 3000 }).catch(() => {});
    await p.waitForTimeout(SETTLE_MS);
    await dismiss(p);
  }
  return true;
}

async function auditPage(p, appId, trail, report) {
  const where = [appId, ...trail].join(" › ");
  if (!(await openApp(p, appId, trail))) { report.navFail.push(where); return []; }
  // 先去掉螢幕外的，再把大量重複的格子抽樣：行事曆會先畫出去年一整年的日期格，
  // 以前直接取前 40 個全是螢幕外的格子，整頁變成「點過 0 個」，底下真正的按鈕都沒點到
  const all = (await listClickables(p)).filter(it => !it.offscreen);
  const groupSize = new Map();
  for (const it of all) groupSize.set(`${it.tag}.${it.cls}`, (groupSize.get(`${it.tag}.${it.cls}`) || 0) + 1);
  const taken = new Map();
  const items = all.filter(it => {
    const key = `${it.tag}.${it.cls}`;
    if (groupSize.get(key) <= GRID_GROUP) return true;
    // 抽樣只取在畫面裡、沒被懸浮頂欄蓋住的格子
    if (!it.onTop || it.top < 0 || it.top + it.h > VIEW.height) return false;
    const n = (taken.get(key) || 0) + 1;
    taken.set(key, n);
    return n <= GRID_SAMPLE;
  }).slice(0, MAX_PER_PAGE);
  const opened = [];
  for (const it of items) {
    if (it.offscreen) continue;
    if (SKIP_TEXT.test(it.text) || it.target === "_blank" || /^https?:/.test(it.href)) { report.skipped.push(`${where} › ${it.text}`); continue; }
    if (it.h < 44 && it.text && !/page-back-btn/.test(it.cls)) report.small.push(`${where} › ${it.text}（${it.h}px）`);
    // 每次重新進到這頁，點第 n 個（文字要對得上，防止順序變了點錯）
    if (!(await openApp(p, appId, trail))) { report.navFail.push(where); break; }
    const now = await listClickables(p);
    const target = now.find(x => x.idx === it.idx && x.text === it.text) || now.find(x => x.text === it.text && x.cls === it.cls);
    if (!target) continue;
    // 有些公告晚一點才跳出來，點之前再關一次
    await dismiss(p);
    const loc = p.locator(`[data-audit-idx="${target.idx}"]`).first();
    await loc.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
    // 有的容器是平滑捲動，等捲完再量位置
    await p.waitForTimeout(400);
    const isCovered = () => loc.evaluate(el => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !(top && (top === el || el.contains(top)));
    }).catch(() => true);
    let covered = await isCovered();
    // 定時跳出的公告可能剛好在這時蓋上來：關掉再看一次
    if (covered) { await dismiss(p); covered = await isCovered(); }
    if (covered) {
      // 記下是誰蓋住的，省得再開瀏覽器查
      const by = await loc.evaluate(el => {
        const r = el.getBoundingClientRect();
        const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        const cls = n => `${n.tagName.toLowerCase()}.${String(n.className?.baseVal ?? n.className).split(" ").filter(Boolean).slice(0, 2).join(".")}`;
        const dlg = t?.closest(".modal-overlay,[role=dialog]")?.innerText?.slice(0, 30).replace(/\s+/g, " ");
        return t ? [t, t.parentElement].filter(Boolean).map(cls).join(" < ") + (dlg ? ` 「${dlg}」` : "") : "?";
      }).catch(() => "?");
      report.covered.push(`${where} › ${it.text}（被 ${by} 蓋住）`);
      continue;
    }
    let chooser = false;
    const onChooser = () => { chooser = true; };
    p.once("filechooser", onChooser);
    // window.open 開新視窗（例如築境）也算有反應
    const onPopup = (pop) => { chooser = true; pop.close().catch(() => {}); };
    p.once("popup", onPopup);
    const before = await fingerprint(p);
    report.checked++;
    const errsBefore = report.errors.length;
    await loc.click({ timeout: 3000 }).catch(e => report.clickFail.push(`${where} › ${it.text}：${String(e.message).slice(0, 60)}`));
    // 先看一眼：轉一下就停的重新整理圈圈也算有反應
    await p.waitForTimeout(250);
    const mid = await fingerprint(p);
    await p.waitForTimeout(Math.max(0, SETTLE_MS - 250));
    const after = await fingerprint(p);
    p.off("filechooser", onChooser);
    p.off("popup", onPopup);
    const midChanged = before.states !== mid.states || before.looks !== mid.looks || before.text !== mid.text;
    const changed = chooser || midChanged || before.text !== after.text || before.states !== after.states || before.looks !== after.looks || before.layers !== after.layers || before.url !== after.url;
    if (!changed) report.dead.push(`${where} › ${it.text || it.cls}`);
    const off = await offscreenLayers(p);
    if (off.length) report.offscreen.push(`${where} › ${it.text}：${off.join("；")}`);
    if (report.errors.length > errsBefore) report.errorAt.push(`${where} › ${it.text}`);
    // 開了新頁（多一層，或同一層裡換了標題，例如設定的子頁）就記下來，DEEP_APPS 會再巡下一層
    if (changed && it.text && (after.layers > before.layers || after.titles !== before.titles)) opened.push(it.text);
  }
  return opened;
}

(async () => {
  const only = process.argv.slice(2);
  const apps = only.length ? only : APPS;
  const report = { checked: 0, dead: [], offscreen: [], covered: [], clickFail: [], navFail: [], skipped: [], small: [], errors: [], errorAt: [] };
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: VIEW, isMobile: true, hasTouch: true, timezoneId: "Asia/Taipei" });
  // Next 開發模式左下角的角標正式站沒有，會擋住底部分頁列，先藏起來
  await ctx.addInitScript(() => {
    const hide = () => { const s = document.createElement("style"); s.textContent = "nextjs-portal{display:none!important}"; document.documentElement.appendChild(s); };
    if (document.documentElement) hide(); else document.addEventListener("DOMContentLoaded", hide);
  });
  const p = await ctx.newPage();
  p.on("pageerror", e => report.errors.push(`pageerror ${e.message.slice(0, 160)}`));
  p.on("dialog", d => d.dismiss().catch(() => {}));
  await p.route("http://127.0.0.1:9/**", route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ choices: [{ message: { role: "assistant", content: "好。" }, finish_reason: "stop" }] }) }));
  await p.goto(`${BASE}/qa-preview`, { waitUntil: "load", timeout: 240000 });
  await p.waitForURL(`${BASE}/`, { timeout: 180000 });
  await p.waitForTimeout(6000);
  const enter = p.locator(".splash-enter-button");
  if (await enter.count()) { await enter.click().catch(() => {}); await p.waitForTimeout(2500); }
  await dismiss(p);

  for (const appId of apps) {
    const t0 = Date.now();
    // AUDIT_TRAIL="夏以晝預設" 只巡某個子頁（多層用 › 分隔），例如現實世界的角色頁
    if (process.env.AUDIT_TRAIL) { await auditPage(p, appId, process.env.AUDIT_TRAIL.split("›").map(x => x.trim()), report); continue; }
    const opened = await auditPage(p, appId, [], report);
    if (DEEP_APPS.has(appId)) {
      for (const sub of [...new Set(opened)]) await auditPage(p, appId, [sub], report);
    }
    console.log(`… ${appId} ${Math.round((Date.now() - t0) / 1000)}s`);
  }
  await b.close();

  const outDir = path.join(process.cwd(), "output");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "click-audit.json"), JSON.stringify(report, null, 2));
  const show = (title, list) => { if (list.length) { console.log(`\n## ${title}（${list.length}）`); list.forEach(x => console.log(`- ${x}`)); } };
  show("點了沒反應", report.dead);
  show("打開的頁面在螢幕外", report.offscreen);
  show("被別的東西蓋住點不到", report.covered);
  show("點擊失敗", report.clickFail);
  show("進不去這頁", report.navFail);
  show("點了之後頁面報錯", report.errorAt);
  show("頁面錯誤", [...new Set(report.errors)]);
  console.log(`\n點過 ${report.checked} 個；略過 ${report.skipped.length} 個會改資料的按鈕；小於 44px ${report.small.length} 個（見 output/click-audit.json）`);
  process.exit(report.dead.length || report.offscreen.length || report.covered.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
