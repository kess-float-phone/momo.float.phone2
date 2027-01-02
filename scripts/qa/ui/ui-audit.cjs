#!/usr/bin/env node
/* eslint-disable */
// 介面驗收：正式打包的版本，用假資料走過 pages.cjs 列的每個畫面，四種組合（320／390 × 淺色／深色）量實際畫出來的樣子。
//
//   npm run check:ui                     打包、量全部
//   npm run check:ui -- --changed        只量這次改到的（改共用元件會帶到所有用到它的 App）
//   npm run check:ui -- --app story,game 只量這幾個
//   npm run check:ui -- --app settings --only 通知   路徑裡有這幾個字的才量
//   npm run check:ui -- --shard 1/4         分四台跑，這是第一台（PR 自動檢查用）
//   npm run check:ui -- --url http://localhost:3418  用已經開著的網站（要有 /qa-preview），不打包
//   npm run check:ui -- --build             只打包假資料版到 .next-ui，不量（PR 自動檢查先打包一次）
//   npm run check:ui -- --prebuilt          用打包好的 .next-ui 直接量，不重打包
//
// 量什麼、多少算錯寫在 in-page.js 和這裡的 LIMIT。失敗的印在最後；程式判斷不了的列在「要人看」，不算通過。
// 報告：output/ui-audit.md、output/ui-audit.json。需要 playwright（NODE_PATH 指到有裝的地方也可以）和中文字型（fonts-noto-cjk）。
const fs = require("node:fs"), path = require("node:path"), { spawn, execFileSync } = require("node:child_process");
const ROOT = path.resolve(__dirname, "..", "..", ".."), OUT = process.env.UI_AUDIT_OUT ?? path.join(ROOT, "output"), PREVIEW = path.join(ROOT, "app", "qa-preview");
const { APPS, SETS, EXTRA, KEEP_OUT, seen: agreed, SYSTEM, artShift } = require("./pages.cjs");
const FLOWS = require("./flows.cjs"), makeHands = require("./hands.cjs");
const LIMIT = { geometry: .5, ink: 1, text: 4.5, icon: 3, plain: 3, gone: 1.5 }; // plain：一段普通的字，低於 3 擋，3 到 4.5 列出來給人看
const COMBOS = [[390, "light"], [320, "light"], [390, "dark"], [320, "dark"]], HEIGHT = 844, SCALE = 3;
const args = process.argv.slice(2), flag = key => args.includes(`--${key}`), value = key => { const i = args.indexOf(`--${key}`); return i < 0 ? undefined : args[i + 1]; };

/** 藏字用的樣式。data-ink-frozen：拍的時候停掉過場 */
const HIDE_INK = `[data-hide-ink] *,[data-hide-ink] *::before,[data-hide-ink] *::after{caret-color:transparent!important;color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important}[data-hide-ink] :is(svg,img[data-ink]){opacity:0!important}
  [data-ink-frozen] *,[data-ink-frozen] *::before,[data-ink-frozen] *::after{transition:none!important}`;
/** 有字、沒字各拍一張。過場要停到字放回來以後：transition: all 的按鈕褪字要 0.2 秒，拍太早「底色」還混著字，對比會量低 */
async function inkShots(page, shot) {
  const mark = (name, on) => page.evaluate(([n, v]) => { document.documentElement.toggleAttribute(n, v); void document.documentElement.offsetHeight; /* 先讓樣式生效 */ }, [name, on]);
  await mark("data-ink-frozen", true);
  const shown = await shot(); await mark("data-hide-ink", true); await page.waitForTimeout(30);
  const hidden = await shot(); await mark("data-hide-ink", false); await mark("data-ink-frozen", false);
  return [shown, hidden];
}

// ── 這次改到哪些 App ──
/** 從一個檔案開始，全部會用到的檔案 */
function reachable(entry) {
  const read = file => { try { return fs.readFileSync(path.join(ROOT, file), "utf8"); } catch { return ""; } };
  const resolve = (from, spec) => { const base = spec.startsWith("@/") ? spec.slice(2) : path.posix.join(path.posix.dirname(from), spec); return [base, `${base}.tsx`, `${base}.ts`, `${base}/index.ts`, `${base}/index.tsx`].find(file => /\.(tsx?|css)$/.test(file) && fs.existsSync(path.join(ROOT, file))); };
  const seen = new Set([entry]), todo = [entry]; while (todo.length) { const file = todo.pop(); for (const m of read(file).matchAll(/(?:from\s+|import\s*\(?\s*)["'](@\/[^"']+|\.[^"']+)["']/g)) { const next = resolve(file, m[1]); if (next && !seen.has(next)) { seen.add(next); todo.push(next); } } } return seen;
}
function appsTouching(files) {
  const owned = new Map(Object.entries(APPS).flatMap(([id, app]) => app.css.map(name => [`styles/${name}.css`, id])));
  const hit = new Set();
  for (const file of files) {
    if (/^scripts\/qa\/(ui\/|seed-page)/.test(file)) return Object.keys(APPS);
    if (/^(styles|components|app)\/.*\.css$/.test(file)) { if (!owned.has(file)) return Object.keys(APPS); hit.add(owned.get(file)); }
  }
  const code = files.filter(file => /^(components|app)\/.*\.tsx?$/.test(file));
  if (code.length) for (const [id, app] of Object.entries(APPS)) { const all = reachable(app.entry); if (code.some(file => all.has(file))) hit.add(id); }
  return [...hit];
}
function changedFiles() {
  const git = (...list) => execFileSync("git", list, { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
  const base = git("merge-base", "HEAD", value("base") ?? "origin/main")[0];
  return [...new Set([...git("diff", "--name-only", base), ...git("ls-files", "--others", "--exclude-standard")])];
}
function plan() {
  let ids = value("app")?.split(",") ?? Object.keys(APPS);
  if (flag("changed")) ids = appsTouching(changedFiles());
  const jobs = [];
  for (const id of ids) { if (!APPS[id]) throw new Error(`沒有這個 App：${id}`);
    for (const p of APPS[id].paths) jobs.push({ app: id, path: p, set: "" });
    if (!flag("map")) for (const flow of FLOWS) if (flow.app === id) for (const [width, scheme] of COMBOS) jobs.push({ app: id, path: `${flow.name}（${width}${scheme === "dark" ? "深" : "淺"}）`, set: "", flow: FLOWS.indexOf(flow), shape: [width, scheme] });
    if (id !== "chat" && id !== "gallery") for (const set of Object.keys(SETS)) for (const p of [...SETS[set], ...(EXTRA[set]?.[id] ?? [])]) jobs.push({ app: id, path: p, set }); }
  if (flag("crawl")) return ids.map(id => ({ app: id, path: "", set: value("set") ?? "" }));
  const picked = value("only") ? jobs.filter(job => `${job.set} ${job.path}`.includes(value("only"))) : jobs, [part, parts] = (value("shard") ?? "1/1").split("/").map(Number);
  if (parts < 2) return picked;
  // 分幾台機器跑：同一個 App、同一份資料每 8 頁一包，輪流發
  const packs = []; for (const job of picked) { const last = packs.at(-1), key = `${job.set}|${job.app}`; if (last?.key === key && last.list.length < 8) last.list.push(job); else packs.push({ key, list: [job] }); }
  return packs.filter((_, i) => i % parts === part - 1).flatMap(pack => pack.list);
}

/** 照畫面上實際開著的 App 決定跟誰比：聊天裡按一列會跳到「現實世界」，那一頁是系統介面，不跟聊天的彈窗比 */
const styleGroup = (shown, app) => SYSTEM.includes(shown || app) ? "system" : app === "gallery" ? "" : "own";

// ── 一個工人：開瀏覽器量分到的那幾頁 ──
async function work(jobs, base, file) {
  const { chromium, devices } = require("playwright"), sharp = require(path.join(ROOT, "node_modules", "sharp")), { reply } = require("./mock-net.cjs");
  const browser = await chromium.launch(process.env.UI_AUDIT_CHROME ? { executablePath: process.env.UI_AUDIT_CHROME } : {});
  const results = [], inPage = fs.readFileSync(path.join(__dirname, "in-page.js"), "utf8");
  // 主程式被停掉時工人跟著停，免得舊的一輪繼續寫同一份結果
  const parent = process.ppid; setInterval(() => { if (process.ppid !== parent) process.exit(1); }, 2000).unref();
  let page, cdp, set, app, shape = [390, "light"];
  const size = width => cdp.send("Emulation.setDeviceMetricsOverride", { width, height: HEIGHT, deviceScaleFactor: SCALE, mobile: true, screenWidth: width, screenHeight: HEIGHT });
  const notices = async () => { for (let i = 0; i < 4; i++) { if (!await page.evaluate(keep => { const b = [...document.querySelectorAll("button")].find(x => /^(我知道了|知道了|稍後|永不顯示)$/.test((x.innerText || "").trim()) && window.__ui.inView(x) && !(keep && x.closest(".modal-overlay")?.innerText.includes(keep))); b?.click(); return Boolean(b); }, set === "news" ? "這次更新了什麼" : "")) break; await page.waitForTimeout(250); } };
  const home = async () => { await page.goto(`${base}/`); await page.waitForSelector(".splash-enter-button", { timeout: 30000 }); await page.waitForTimeout(400); await page.evaluate(() => document.querySelector(".splash-enter-button")?.click()); await page.waitForTimeout(900); await notices(); };
  async function start(next) {
    await page?.context().close();
    const context = await browser.newContext({ ...devices["iPhone 13"], deviceScaleFactor: SCALE, viewport: { width: 390, height: HEIGHT }, timezoneId: "Asia/Taipei", locale: "zh-TW", colorScheme: "light", reducedMotion: "reduce" });
    await context.addInitScript(HIDE_INK => { try { localStorage.setItem("float_color_scheme_v1", "auto"); } catch {}
      // 蘋果的字型這裡沒有：用外形相近的代替，上下的量照蘋果的，量到的才是手機上的位置
      document.addEventListener("DOMContentLoaded", () => { const s = document.createElement("style"); s.textContent = `@font-face{font-family:"PingFang TC";src:local("Noto Sans CJK TC"),local("NotoSansCJKtc-Regular");ascent-override:106%;descent-override:34%;line-gap-override:0%}@font-face{font-family:"SF Pro Text";src:local("Inter"),local("Inter Regular"),local("Liberation Sans"),local("Arial");ascent-override:95.2%;descent-override:24.1%;line-gap-override:0%}nextjs-portal{display:none!important}
        [data-measuring] *{text-decoration:none!important}[data-measuring] *::before,[data-measuring] *::after{color:transparent!important;-webkit-text-fill-color:transparent!important}
        ${HIDE_INK}`; document.head.append(s); }); }, HIDE_INK);
    // 要使用者在系統視窗按「允許」的兩件事（通知、持久保存），這裡當作她按了允許，開關才測得到
    await context.addInitScript(() => { try { Object.defineProperty(Notification, "permission", { get: () => localStorage.qa_notify ?? "default" }); Notification.requestPermission = async () => (localStorage.qa_notify = "granted"); } catch {}
      try { navigator.storage.persist = async () => { if (!navigator.userActivation.isActive) return false; localStorage.qa_persist = "1"; return true; }; navigator.storage.persisted = async () => localStorage.qa_persist === "1"; } catch {} });
    await context.addInitScript(inPage);
    await context.route(url => url.hostname !== "localhost" || url.pathname.startsWith("/api/"), route => { const body = reply(new URL(route.request().url())); if (body === null) return route.abort(); return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, body: typeof body === "string" ? body : JSON.stringify(body) }); });
    page = await context.newPage(); page.on("dialog", d => d.dismiss().catch(() => {})); cdp = await context.newCDPSession(page);
    await page.goto(`${base}/qa-preview?set=${next}`); await page.waitForFunction(() => document.querySelector("#seed")?.textContent.startsWith("done"), null, { timeout: 120000 });
    const broken = (await page.textContent("#seed")).slice(5).trim(); if (broken) throw new Error(`假資料沒放好：${broken}`);
    set = next; await page.waitForTimeout(1200); await home(); await page.waitForTimeout(1200); await notices(); app = undefined;
  }
  /** tap：操作驗收用真的觸控走過去；量畫面只是要到那一頁，直接按就好 */
  /** 手指按著不放（桌面進編輯那種靠計時的）；「長按」是右鍵選單那種 */
  async function grip(text) {
    const at = await page.evaluate(t => { const el = window.__ui.find(t); if (!el) return null; const q = el.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; }, text); if (!at) return false;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] }); await page.waitForTimeout(1100); await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); return true;
  }
  /** 「填 X」：在看得到的第一個輸入框打字再按 Enter。沒存就離開會問、要先搜尋才進得去的，靠這個走到 */
  async function fill(text) {
    const box = await page.evaluateHandle(() => [...document.querySelectorAll("textarea,input:not([type]),input[type=text],input[type=search]")].find(e => window.__ui.inView(e) && window.__ui.onTop(e)) ?? null); if (!box.asElement()) return false;
    await box.asElement().fill(text); await box.asElement().press("Enter"); return true;
  }
  async function open(job, tap = text => page.evaluate(t => window.__ui.press(t), text)) {
    if (set !== job.set) await start(job.set);
    await size(shape[0]); await page.emulateMedia({ colorScheme: shape[1], reducedMotion: "reduce" });
    if (job.app === "worldbuilder" || job.app === "gallery") { await page.goto(`${base}/${job.app === "gallery" ? "ui-gallery" : "world-builder"}`); await page.waitForTimeout(2200); app = undefined; }
    else if (job.app === "home") { await home(); await page.waitForTimeout(700); app = undefined; }
    // 這幾個離開後還留著，要重開網頁才是乾淨的；其他的換去別的 App 再回來就好
    else { const launch = id => page.evaluate(appId => window.dispatchEvent(new CustomEvent("open-app", { detail: { appId } })), id);
      if (app !== job.app || ["game", "xiaohongshu", "mapmode", "mixology"].includes(job.app)) await home(); else { await launch("focus"); await page.waitForTimeout(250); }
      await launch(job.app); await page.waitForTimeout(900); await notices(); app = job.app; }
    for (const raw of job.path.split("/").filter(Boolean)) { const step = raw.replace(/\?$/, ""), optional = raw !== step; let ok = false; /* 尾巴有「?」＝有出現才按（提醒、待確認） */ for (let i = 0; i < (optional ? 1 : 4) && !(ok = step === "點一下中間" ? await page.touchscreen.tap(shape[0] / 2, HEIGHT / 2).then(() => true) : step.startsWith("填 ") ? await fill(step.slice(2)) : step.startsWith("按住 ") ? await grip(step.slice(3)) : step.startsWith("長按 ") ? await page.evaluate(t => window.__ui.hold(t), step.slice(3)) : await tap(step)); i++) await page.waitForTimeout(400); if (!ok && !optional) return `找不到「${step}」`; await page.waitForTimeout(600); }
    return "";
  }
  // 不用 page.screenshot：它會先把寬度改回 390
  const snap = async file => sharp(Buffer.from((await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 85 })).data, "base64")).resize({ height: HEIGHT }).jpeg({ quality: 82 }).toFile(file);
  async function ink() {
    await page.evaluate(() => window.__ui.prepare()); await page.waitForTimeout(60);
    const list = await page.evaluate(() => window.__ui.boxes());
    const shot = async () => sharp(Buffer.from((await cdp.send("Page.captureScreenshot", { format: "png" })).data, "base64")).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const [A, B] = await inkShots(page, shot);
    await page.evaluate(() => window.__ui.restore());
    return list.flatMap(q => measureInk(A.data, B.data, A.info.width, q));
  }
  const hands = makeHands(() => page, { open: (id, where) => open({ app: id, path: where, set: "" }, touch), reload: async () => { await page.waitForTimeout(600); app = undefined; await home(); } });
  const touch = text => hands.touch(text);
  /** 自己找路（--crawl）：從 pages.cjs 已經有的每一頁開始，把還沒按過的按鈕按一次，看到還沒驗收過的頁面、彈窗就記下怎麼走。找到的路徑自己貼回 pages.cjs */
  async function crawl(row) {
    const { list, shows } = require("./surfaces.cjs"), known = JSON.parse(fs.readFileSync(path.join(__dirname, "surfaces.json"), "utf8")), left = new Map(list().filter(x => known.missing.includes(x.id) && x.apps.includes(row.app)).map(x => [x.id, x]));
    // 程式碼裡看得出「按哪顆會打開還沒看過的畫面」，第一輪每一頁只按那些；第二輪才把其他沒按過的每個名字按一次
    const queue = [...APPS[row.app].paths], tried = new Set(queue.flatMap(p => p.split("/"))); row.crawled = []; let until = Date.now() + Number(value("minutes") ?? 6) * 60000;
    const look = () => page.evaluate(() => ({ ...window.__ui.layout(), seen: window.__ui.surfaces() })), aims = label => [...left.values()].some(x => x.by?.some(t => label.includes(t)));
    const later = []; let first = true;
    while ((queue.length || first) && left.size && Date.now() < until) {
      if (!queue.length) { first = false; until = Math.min(until, Date.now() + 90000); queue.push(...later); if (!queue.length) break; }
      queue.sort((x, y) => aims(y.split("/").at(-1)) - aims(x.split("/").at(-1))); const where = queue.shift(), arrive = async () => await open({ app: row.app, path: where, set: row.set }) ? null : look();
      let here = await arrive().catch(() => null), dirty = false; if (!here) continue;
      if (first) later.push(where); const names = [...new Set(here.labels)].filter(x => aims(x) || !first && !tried.has(x)).sort((x, y) => aims(y) - aims(x));
      for (const label of names) {
        const key = aims(label) ? `${where}/${label}` : label; if (tried.has(key) || Date.now() > until) continue; tried.add(key);
        try { if (dirty && !await arrive()) break; dirty = false; if (!await page.evaluate(t => window.__ui.press(t), label)) continue; await page.waitForTimeout(500); const next = await look(); dirty = next.labels.join() !== here.labels.join(); if (!dirty) continue;
          const to = [where, label].filter(Boolean).join("/"), hit = [...left.values()].filter(x => shows(x, { app: row.app, seen: next.seen })); hit.forEach(x => left.delete(x.id));
          if (hit.length) row.crawled.push({ path: to, found: hit.map(x => x.id) });
          if (to.split("/").length < 6 && next.labels.some(x => !tried.has(x) || aims(x))) queue.push(to);
        } catch { set = undefined; app = undefined; dirty = true; }
      }
      fs.writeFileSync(file, JSON.stringify([...results, row]));
    }
    row.rest = [...left.keys()];
  }
  for (const job of jobs) {
    const row = { ...job, found: [] }, sure = new Set(); const still = {};
    try {
      if (flag("crawl")) { await crawl(row); results.push(row); fs.writeFileSync(file, JSON.stringify(results)); continue; }
      if (job.flow !== undefined && flag("map")) continue;
      if (job.flow !== undefined) { shape = job.shape; try { await start(""); await FLOWS[job.flow].run(hands); } catch (error) { if (process.env.UI_AUDIT_SHOTS) await snap(path.join(process.env.UI_AUDIT_SHOTS, `操作失敗-${job.path.replace(/[/\s]/g, "_")}.jpg`)).catch(() => {}); throw error; } finally { shape = [390, "light"]; } set = undefined; results.push(row); fs.writeFileSync(file, JSON.stringify(results)); continue; }
      const missing = await open(job); if (missing) { row.error = missing; results.push(row); continue; }
      row.seen = await page.evaluate(() => window.__ui.surfaces());
      if (flag("map")) { if (process.env.UI_AUDIT_SHOTS) for (const scheme of ["light", "dark"]) { await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" }); await page.waitForTimeout(500); await snap(path.join(process.env.UI_AUDIT_SHOTS, `${job.app}-${job.set || "一般"}-${job.path.replace(/[/\s]/g, "_") || "首頁"}-390${scheme[0]}.jpg`)); } results.push(row); fs.writeFileSync(file, JSON.stringify(results)); continue; } // 只對路徑走不走得到、看到哪些畫面，不量
      for (const [width, scheme] of COMBOS) {
        await size(width); await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" }); await page.waitForTimeout(220);
        const combo = `${width}${scheme === "dark" ? "深" : "淺"}`, seen = new Set();
        const now = await page.evaluate(() => window.__ui.geometry()); if (scheme === "light") still[width] = now; else { let hits = compareSchemes(still[width], now); if (hits.length) { /* 排到一半量到的不算：原地換回淺色、再換深色，各重量一次，兩次都不同才算 */ const redo = async mode => { await page.emulateMedia({ colorScheme: mode, reducedMotion: "reduce" }); await page.waitForTimeout(600); return page.evaluate(() => window.__ui.geometry()); }; const pale = await redo("light"), again = new Set(compareSchemes(pale, await redo("dark")).map(h => h.at + h.value)); hits = hits.filter(h => again.has(h.at + h.value)); } row.found.push(...hits.map(h => ({ ...h, combo }))); }
        for (let i = 0; i < 4; i++) {
          if (!await page.evaluate(n => window.__ui.scrollTo(n), i) && i) break;
          if (i) await page.waitForTimeout(110);
          if (process.env.UI_AUDIT_SHOTS) await snap(path.join(process.env.UI_AUDIT_SHOTS, `${job.app}-${job.set || "一般"}-${job.path.replace(/[/\s]/g, "_") || "首頁"}-${width}${scheme[0]}${i || ""}.jpg`));
          const shown = await page.evaluate(() => document.querySelector(".phone-shell")?.dataset.activeApp), group = styleGroup(shown, job.app);
          if (group === "own") (row.own ??= []).push(...(await page.evaluate(() => window.__ui.ownRoles())).map(item => ({ ...item, combo, app: shown || job.app })));
          if (group === "system") (row.roles ??= []).push(...(await page.evaluate(() => window.__ui.roles())).map(item => ({ ...item, combo })));
          if (flag("roles")) continue;
          const look = async () => [...(await ink()).flatMap(judge), ...(await page.evaluate(() => window.__ui.rules())).map(x => ({ ...x, kind: "fail" }))];
          let hits = await look();
          // 底圖還沒換完、提示還沒收掉都會量錯：有異常就等一下再量，每次都有才算（真的歪，量幾次都歪）
          const key = hit => `${hit.rule}|${hit.at}|${hit.name}`, bad = hit => hit.kind === "fail" && !sure.has(key(hit));
          for (const ms of [600, 3000]) { if (!hits.some(bad)) break; await page.waitForTimeout(ms); const again = new Set((await look()).map(key)); hits = hits.filter(hit => !bad(hit) || again.has(key(hit))); }
          for (const hit of hits) if (hit.kind === "fail") sure.add(key(hit)); // 這一頁已經確定歪的，換寬度、深淺就不再等
          for (const hit of hits) {
            if (seen.has(key(hit))) continue; seen.add(key(hit)); row.found.push({ ...hit, combo });
          }
        }
        await page.evaluate(() => window.__ui.scrollTo(0));
      }
    } catch (error) { row.error = String(error.message).split("\n")[0].slice(0, 200); await page?.context().close().catch(() => {}); page = undefined; set = undefined; }
    results.push(row); fs.writeFileSync(file, JSON.stringify(results));
  }
  fs.writeFileSync(file, JSON.stringify(results)); await browser.close();
}
function measureInk(a, b, width, q) {
  const pad = q.box ? 1.5 : 0, x0 = Math.ceil(Math.max(q.x + pad, q.x0) * SCALE), x1 = Math.floor(Math.min(q.x + q.w - pad, q.x1) * SCALE), y0 = Math.ceil((q.y + pad) * SCALE), y1 = Math.floor((q.y + q.h - pad) * SCALE);
  const diff = i => Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  let best = 0, spot = 0, l = 1e9, r = -1, t = 1e9, o = -1;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * width + x) * 3, d = diff(i); if (d > best) { best = d; spot = i; } }
  if (best < 24) return [];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (diff((y * width + x) * 3) > best * .45) { if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > o) o = y; }
  const light = (buffer, i) => { const [x, y, z] = [0, 1, 2].map(k => { const v = buffer[i + k] / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * x + .7152 * y + .0722 * z; };
  const p = light(a, spot), s = light(b, spot);
  return [{ ...q, dx: (l + r + 1) / 2 / SCALE - (q.x + q.w / 2) - (q.spine ?? 0) /* 書背那一邊的粗框不算在面上 */, dy: (t + o + 1) / 2 / SCALE - (q.y + q.h / 2), contrast: (Math.max(p, s) + .05) / (Math.min(p, s) + .05) }];
}
/** 一個框的結果：排版框偏、墨色偏、字太淡算失敗；圖示本身左右不對稱、只有英文數字的墨色、圖示的對比，交給人看 */
function judge(q) {
  const out = [], add = (kind, rule, value) => out.push({ kind, rule, name: q.name, at: q.at, value: `${value}（${q.w.toFixed(0)}×${q.h.toFixed(0)}）` }), far = (n, max) => Math.abs(n) > max + .01, px = n => `${n > 0 ? "+" : ""}${n.toFixed(1)}`;
  if (q.plain) { if (q.contrast < LIMIT.plain) add(q.size >= 40 && q.contrast >= LIMIT.gone ? "look" : "fail", /* 40 以上的大字（桌面時鐘）細一點也認得出來，列給人看 */ q.contrast < LIMIT.gone ? "看不到字" : "字太淡", q.contrast.toFixed(1)); else if (q.contrast < LIMIT.text) add("look", "內文偏淡", q.contrast.toFixed(1)); return out; }
  const x = q.centered, y = q.one && (q.box || q.ctl) && !q.top;
  const gx = x && far(q.gx, q.icons && q.text ? LIMIT.ink : LIMIT.geometry) /* 圖示加字：用畫出來的線算，跟墨色同一個標準 */, gy = y && !q.text && far(q.gy, LIMIT.geometry) /* 字的上下看墨色：字型自己的上下留白不一樣高 */, ix = x && !q.dots && far(q.dx, LIMIT.ink), iy = y && far(q.dy, LIMIT.ink);
  if (/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+$/u.test(q.text)) q = { ...q, text: "" }; // 只有表情符號：顏色是圖，不是字色
  const soft = !q.text || q.latin || (q.stacked && !ix);
  if (gx || gy) add("fail", "排版偏", `${gx ? `左右 ${px(q.gx)} ` : ""}${gy ? `上下 ${px(q.gy)}` : ""}`.trim());
  else if (ix || iy) add(soft ? "look" : "fail", "墨色偏", `${ix ? `左右 ${px(q.dx)} ` : ""}${iy ? `上下 ${px(q.dy)}` : ""}`.trim());
  if (q.text && !q.off && q.contrast < LIMIT.gone) add("fail", "看不到字", q.contrast.toFixed(1));
  else if (q.contrast < (!q.text || q.size >= 18.66 ? LIMIT.icon : LIMIT.text)) add(q.off ? "off" : q.text ? "fail" : "look", q.text && !q.off ? "字太淡" : "對比", q.contrast.toFixed(1)); // 大字跟圖示同一個標準；停用中的本來就淡，另外列
  return out;
}

// ── 同一種元件跨頁比對 ──
const SLACK = { 字級: .1, 行高: .04, 字距: .006, 高: 1, 寬: 1, 圓角: 1, 內距: 1, 位置: 1.5 };
/** 每種用途、每種組合各比各的：tokens.css 有寫的照那份（want），沒寫的照大多數頁面的樣子。不一樣的記成那一頁的失敗 */
function compareRoles(rows) {
  const all = rows.flatMap(row => (row.roles ?? []).map(item => ({ row, ...item }))), most = new Map();
  for (const { role, combo, look, want } of all) for (const [key, value] of Object.entries(look)) if (!(key in (want ?? {}))) { const id = `${role}|${combo}|${key}`, n = most.get(id) ?? new Map(); n.set(value, (n.get(value) ?? 0) + 1); most.set(id, n); }
  const usual = (role, combo, key) => [...most.get(`${role}|${combo}|${key}`)].sort((a, b) => b[1] - a[1])[0][0];
  for (const { row, role, combo, look, want, name, at } of all) {
    const off = Object.entries(look).map(([key, value]) => [key, value, want && key in want ? want[key] : usual(role, combo, key)]).filter(([key, value, right]) => typeof right === "number" ? !(Math.abs(value - right) <= SLACK[key]) : String(value) !== String(right));
    if (off.length) row.found.push({ kind: "fail", rule: "同種不同樣", name: `${role}「${name}」`, at, value: off.map(([key, value, right]) => `${key} ${value}，該是 ${right}`).join("；"), combo });
  }
}

/** 有自己風格的 App：跟自己大多數頁面比。字型、粗細不同是用錯字，算失敗；字級、高度、圓角可能是刻意的，交給人看 */
function compareOwn(rows) {
  const count = new Map(), all = rows.flatMap(row => (row.own ?? []).map(item => ({ row, ...item }))), id = (app, role, combo, key) => `${app}|${role}|${combo}|${key}`; // app 是畫面上實際開著的那個，從哪個 App 走過去的不算
  for (const { row, app = row.app, role, combo, look } of all) for (const [key, v] of Object.entries(look)) { const n = count.get(id(app, role, combo, key)) ?? new Map(); n.set(v, (n.get(v) ?? 0) + 1); count.set(id(app, role, combo, key), n); }
  for (const { row, app = row.app, role, combo, look, name, at } of all) { const off = { fail: [], look: [] };
    for (const [key, v] of Object.entries(look)) { const list = [...count.get(id(app, role, combo, key))].sort((a, b) => b[1] - a[1]), total = list.reduce((n, x) => n + x[1], 0), [usual, n] = list[0]; if (total < 4 || n < total * .6 || (typeof v === "number" ? Math.abs(v - usual) <= 1 : v === usual)) continue; off[/字型|粗細/.test(key) ? "fail" : "look"].push(`${key} ${v}，這個 App 其他頁是 ${usual}`); }
    for (const kind of ["fail", "look"]) if (off[kind].length) row.found.push({ kind, rule: "同一個 App 不同樣", name: `${role}「${name}」`, at, value: off[kind].join("；"), combo }); }
}
/** 同一個寬度、同一份資料、同一個狀態換深淺色：字的起點、控制項的位置大小、卡片內距都不能變。外框整塊移了、縮了，裡面跟著動的不重複報，只報那個外框 */
function compareSchemes(light, dark) {
  const near = n => Math.abs(n) <= 1, blamed = new Set(), out = [];
  const shift = id => { const a = light.frames[id], b = dark.frames[id]; return a && b && { l: b.l - a.l, r: b.r - a.r, t: b.t - a.t, b: b.b - a.b }; };
  // 一邊的距離不變，或中心的距離不變，就是跟著外框
  const follows = (me, box, [from, to]) => near(me[from] - box[from]) || near(me[to] - box[to]) || near((me[from] + me[to] - box[from] - box[to]) / 2);
  const same = d => near(d.l) && near(d.r) && near(d.t) && near(d.b), up = id => id.replace(/>?[^>]+$/, "");
  for (const [id, a] of Object.entries(light.items)) { const b = dark.items[id]; if (!b || a.text !== b.text) continue;
    const d = { 左右: b.x - a.x, 上下: b.y - a.y, 寬: (b.w ?? 0) - (a.w ?? 0), 高: (b.h ?? 0) - (a.h ?? 0), 左內距: (b.pl ?? 0) - (a.pl ?? 0), 右內距: (b.pr ?? 0) - (a.pr ?? 0), 行數: (b.rows ?? 0) - (a.rows ?? 0) }, off = Object.entries(d).filter(([, n]) => !near(n)); if (!off.length) continue;
    const pads = !near(d.左內距) || !near(d.右內距), inner = { l: d.左右, r: (b.r ?? b.x + (b.w ?? 0)) - (a.r ?? a.x + (a.w ?? 0)), t: d.上下, b: d.上下 }; let me = a.text ? inner : shift(id), at = a.text ? id : up(id), top = "";
    if (!pads && me) for (; at; at = up(at)) { const box = shift(at); if (!box || same(box) || !follows(me, box, ["l", "r"]) || (!near(me.t) || !near(me.b)) && !a.text && !follows(me, box, ["t", "b"])) break; top = at; me = box; }
    if (top) { if (blamed.has(top)) continue; blamed.add(top); const box = shift(top), f = light.frames[top], value = [["左", box.l], ["右", box.r], ["上", box.t], ["下", box.b]].filter(([, n]) => !near(n)).map(([k, n]) => `${k}邊 ${n > 0 ? "+" : ""}${n.toFixed(1)}`).join("；"); out.push({ d: null, kind: "fail", rule: "深淺排版不同", name: f.name, at: f.at, value: `外框 ${value}` }); continue; }
    const twin = out.find(x => x.d && near(x.d.左右 - d.左右) && Math.abs(x.d.上下 - d.上下) < .6 && Object.keys(d).every(k => /左右|上下/.test(k) || near(d[k]))); if (twin || blamed.has(id)) continue; blamed.add(id); // 上面多高一截，下面全部跟著往下：只報第一個
    out.push({ d, kind: "fail", rule: "深淺排版不同", name: a.name, at: a.at, value: off.map(([k, n]) => `${k} ${n > 0 ? "+" : ""}${n.toFixed(1)}`).join("；") }); }
  return out.map(({ d, ...hit }) => hit);
}

// ── 報告 ──
function report(rows) {
  compareRoles(rows); compareOwn(rows);
  const groups = new Map(), errors = rows.filter(row => row.error && row.flow === undefined), flows = rows.filter(row => row.flow !== undefined), broken = flows.filter(row => row.error);
  for (const row of rows) for (const hit of row.found) { const kind = KEEP_OUT.some(re => re.test(hit.at)) ? "keep" : agreed(row.app, hit) ? "seen" : artShift(row.app, hit) ? "look" : hit.kind, key = `${kind}|${hit.rule}|${row.app}|${hit.at}`; const g = groups.get(key) ?? { kind, rule: hit.rule, app: row.app, at: hit.at, names: new Set(), pages: new Set(), combos: new Set(), value: hit.value }; g.names.add(hit.name); g.pages.add(`${row.set ? `[${row.set}] ` : ""}${row.path || "首頁"}`); g.combos.add(hit.combo); groups.set(key, g); }
  const some = (set, n) => [...set].slice(0, n).join("、") + (set.size > n ? ` 等 ${set.size} 處` : "");
  const lines = kind => [...groups.values()].filter(g => g.kind === kind).sort((a, b) => a.rule.localeCompare(b.rule) || a.app.localeCompare(b.app)).map(g => `- ${g.rule}｜${g.app}｜${some(g.names, 2)}｜${g.value}｜${g.combos.size === 4 ? "四種都有" : [...g.combos].join(" ")}｜${some(g.pages, 2)}｜\`${g.at}\``);
  const fail = lines("fail"), look = lines("look"), keep = lines("keep"), off = lines("off"), seen = lines("seen"), pages = rows.length - flows.length, done = pages - errors.length;
  const text = [`# 介面驗收`, ``, `畫面 ${done}/${pages}，每個四種組合；操作 ${flows.length - broken.length}/${flows.length} 條。失敗 ${fail.length} 種、走不到 ${errors.length} 頁、要人看 ${look.length} 種、不能改的地方 ${keep.length} 種。`, ``,
    ...(broken.length ? ["## 操作不對", ...broken.map(row => `- ${row.app}｜${row.path}｜${row.error}`), ""] : []),
    ...(errors.length ? ["## 走不到（沒有量）", ...errors.map(row => `- ${row.app}｜${row.set ? `[${row.set}] ` : ""}${row.path || "首頁"}｜${row.error}`), ""] : []),
    ...(fail.length ? ["## 失敗", ...fail, ""] : []), ...(keep.length ? ["## 負責人指定不改，只列出來", ...keep, ""] : []), ...(look.length ? ["## 要人看（程式判斷不了，不算通過）", ...look, ""] : []), ...(seen.length ? ["## 負責人決定維持原色的淡色字", ...seen, ""] : []), ...(off.length ? ["## 停用中的按鈕，本來就淡", ...off, ""] : [])].join("\n");
  return { text, bad: fail.length + errors.length + broken.length };
}

/** --prebuilt：沒有打包好的網站就停，不能默默不量 */
function needBuild(root) { if (!fs.existsSync(path.join(root, ".next-ui", "BUILD_ID"))) throw new Error("--prebuilt：找不到打包好的 .next-ui，先用 --build 打包"); }

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const jobs = plan(); if (!jobs.length) { console.log("這次沒有改到介面，不用量。"); return 0; }
  let base = value("url"), server, placed = false;
  // 打包工具會自己改這兩個檔，量完放回原樣
  const kept = ["tsconfig.json", "next-env.d.ts"].filter(f => fs.existsSync(path.join(ROOT, f))).map(f => [path.join(ROOT, f), fs.readFileSync(path.join(ROOT, f))]);
  const run = (command, list, env = {}) => new Promise((done, fail) => spawn(command, list, { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, ...env } }).on("exit", code => code ? fail(new Error(`${command} ${list.join(" ")} 失敗`)) : done()));
  const env = { NEXT_PUBLIC_SELF_HOSTED_MODE: "1", NEXT_DIST_DIR: ".next-ui", UI_GALLERY: "1", TZ: "Asia/Taipei" };
  try {
    if (!base) {
      if (flag("prebuilt")) needBuild(ROOT);
      else {
        if (fs.existsSync(PREVIEW)) throw new Error("app/qa-preview 已經在了，先確認是不是上次留下來的再刪");
        fs.mkdirSync(PREVIEW); placed = true; fs.copyFileSync(path.join(ROOT, "scripts/qa/seed-page.tsx"), path.join(PREVIEW, "page.tsx")); fs.writeFileSync(path.join(PREVIEW, "samples.json"), JSON.stringify(require("./sample.cjs").all()));
        console.log("打包中…"); await run("npm", ["run", "build"], env);
      }
      if (flag("build")) return 0;
      const port = value("port") ?? "3420"; base = `http://localhost:${port}`;
      server = spawn(process.execPath, [path.join(ROOT, "node_modules/next/dist/bin/next"), "start", "-p", port], { cwd: ROOT, stdio: "ignore", env: { ...process.env, ...env } });
      for (let i = 0; i < 60; i++) { if (await fetch(base).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 500)); }
    }
    // 同一個 App、同一份資料排在一起，少開幾次網頁；分給幾個工人同時跑
    const count = Math.min(Number(value("workers") ?? 4), jobs.length), parts = Array.from({ length: count }, () => []); let k = 0;
    const packs = new Map(); for (const job of jobs) { const key = `${job.set}|${job.app}`; packs.set(key, [...(packs.get(key) ?? []), job]); }
    const chunks = [...packs.values()].flatMap(pack => Array.from({ length: Math.ceil(pack.length / 8) }, (_, i) => pack.slice(i * 8, i * 8 + 8))).sort((a, b) => b.length - a.length);
    for (const pack of chunks) parts.sort((a, b) => a.length - b.length)[0].push(...pack);
    for (const part of parts) part.sort((a, b) => a.set.localeCompare(b.set));
    const rows = (await Promise.all(parts.filter(p => p.length).map(async part => { const id = ++k, input = path.join(OUT, `ui-part-${id}.in.json`), file = path.join(OUT, `ui-part-${id}.json`); fs.writeFileSync(input, JSON.stringify(part)); fs.writeFileSync(file, "[]");
      await new Promise(done => spawn(process.execPath, [__filename, "--work", input, "--url", base, "--out", file, ...["roles", "crawl", "map"].filter(flag).map(key => `--${key}`), ...(value("minutes") ? ["--minutes", value("minutes")] : [])], { stdio: "inherit", env: process.env }).on("exit", done));
      const got = JSON.parse(fs.readFileSync(file, "utf8")); for (const job of part) if (!got.some(row => row.app === job.app && row.path === job.path && row.set === job.set)) got.push({ ...job, found: [], error: "沒有跑完" }); fs.rmSync(input); fs.rmSync(file); return got; }))).flat();
    if (flag("record")) require("./surfaces.cjs").record(rows); const { text, bad } = report(rows); fs.writeFileSync(path.join(OUT, "ui-audit.md"), text); fs.writeFileSync(path.join(OUT, "ui-audit.json"), JSON.stringify(rows)); console.log(flag("full") ? text : text.split("## 要人看")[0]); return bad ? 1 : 0;
  } finally { server?.kill(); if (placed) { fs.rmSync(PREVIEW, { recursive: true, force: true }); for (const [file, text] of kept) fs.writeFileSync(file, text); } }
}
module.exports = { needBuild, HIDE_INK, inkShots, styleGroup, compareRoles, compareOwn, reachable, compareSchemes, appsTouching, judge, measureInk, report, plan, LIMIT };
if (require.main === module) (value("work") ? work(JSON.parse(fs.readFileSync(value("work"), "utf8")), value("url"), value("out")).then(() => 0) : main()).then(code => process.exit(code), error => { console.error(error); process.exit(2); });
