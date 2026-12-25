// 在獨立的瀏覽器環境操作真正的首頁。先以 NEXT_PUBLIC_SELF_HOSTED_MODE=1 啟動 next dev。
// NODE_PATH=<有裝 playwright 的 node_modules> node scripts/qa/appearance.cjs [本機連接埠]
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

const url = new URL("http://127.0.0.1:" + Number(process.argv[2] || 3000));
const assets = path.resolve(__dirname, "../../public");

async function verify(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true,
    locale: "zh-TW", reducedMotion: "reduce", serviceWorkers: "block",
  });
  await context.route("**/*", route => new URL(route.request().url()).origin === url.origin
    ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  const shell = page.locator(".phone-shell");
  const dockLabel = page.locator(".dock .icon-label").first();
  const icon = page.locator('[data-flip-id="icon:chat"]');
  const label = icon.locator(".icon-label");
  const tile = icon.locator(".icon-glyph-box");
  const button = name => page.getByRole("button", { name, exact: true });
  const tap = name => button(name).click();
  const set = (name, value) => page.getByRole("slider", { name, exact: true }).fill(String(value));
  const css = (locator, property) => locator.evaluate((el, key) => getComputedStyle(el)[key], property);
  const upload = async (name, file) => {
    const chooser = page.waitForEvent("filechooser");
    await tap(name);
    await (await chooser).setFiles(path.join(assets, file));
  };
  const enter = async () => {
    await page.locator('[aria-label="Enter"]').click({ timeout: 150000 });
    await page.locator(".dock").waitFor();
    await page.evaluate(() => document.fonts.ready);
  };
  const noPlate = async () => {
    const layers = await tile.evaluate(el => {
      const s = getComputedStyle(el);
      return [s.backgroundColor, s.backgroundImage, s.borderWidth, s.boxShadow, s.backdropFilter,
        getComputedStyle(el, "::before").content, getComputedStyle(el, "::after").content];
    });
    assert.deepEqual(layers, ["rgba(0, 0, 0, 0)", "none", "0px", "none", "none", "none", "none"]);
  };

  await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 300000 });
  await enter();
  assert.equal(await css(label, "fontWeight"), "400");
  assert.equal(await css(label, "fontSize"), "13px");
  assert.equal(await css(dockLabel, "fontSize"), "13px");

  assert.equal(await css(icon, "rowGap"), "1px");
  for (const item of [icon, dockLabel.locator("..")]) {
    const bounds = await item.locator(".icon-glyph").boundingBox();
    const caption = await item.locator(".icon-label").boundingBox();
    assert.ok(Math.abs(caption.y - bounds.y - bounds.height - 1) < 0.1);
  }

  // Check the actual web fonts even on machines with Noto preinstalled.
  for (const family of ["Sans", "Serif"]) {
    const status = await page.evaluate(async name => {
      const url = "/fonts/atelier/Noto" + name + "CJKtc-Regular.woff2";
      const face = new FontFace("Check " + name, "url(" + url + ")");
      await face.load();
      return face.status;
    }, family);
    assert.equal(status, "loaded");
  }
  const rect = await tile.boundingBox();
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.down();
  await button("裝扮").waitFor();
  await page.mouse.up();
  await tap("裝扮");
  for (const style of ["原始", "細線", "霧彩", "墨色", "純文字"]) {
    await tap(style);
    const glyph = icon.locator(".icon-glyph");
    if (style === "原始") await glyph.locator("path").waitFor();
    else if (style === "純文字") await glyph.locator("text").waitFor();
    else assert.match(await glyph.getAttribute("class"), /lucide/);
    if (style === "細線") assert.equal(await css(glyph, "stroke"), "rgb(255, 255, 255)");
    const drawing = await glyph.evaluate(el => el.outerHTML);
    for (const material of ["無底板", "純色", "透明玻璃", "磨砂玻璃"]) {
      await tap(material);
      assert.equal(await glyph.evaluate(el => el.outerHTML), drawing);
      assert.equal(await css(tile, "backgroundImage"), "none");
      assert.equal((await css(tile, "backdropFilter")).includes("blur("), material === "磨砂玻璃");
      if (material === "無底板") await noPlate();
    }
  }
  const alpha = () => tile.evaluate(el => {
    const ctx = document.createElement("canvas").getContext("2d");
    ctx.fillStyle = getComputedStyle(el).backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    return ctx.getImageData(0, 0, 1, 1).data[3];
  });
  await set("底板透明度", 0);
  assert.equal(await alpha(), 255);
  await set("底板透明度", 100);
  assert.equal(await alpha(), 0);
  await tap("重設底板透明度");
  assert.ok(await alpha() > 0 && await alpha() < 255);
  await tap("細線");
  await tap("無底板");
  await tap("換圖");
  await upload("上傳聊天圖示", "mascot.png");
  await tile.locator(".icon-skin-layer").waitFor();
  await noPlate();
  await tap("桌布");
  await upload("新增桌布", "default-wallpaper.webp");
  await page.locator(".phone-wallpaper[data-custom]").waitFor();
  await tap("文字");
  for (const [name, mode] of [["黑體", "sans"], ["混排", "mixed"], ["明體", "serif"]]) {
    await tap(name);
    assert.equal(await shell.getAttribute("data-type-mode"), mode);
    const titleFont = await css(page.locator(".ac-type-test h3"), "fontFamily");
    const bodyFont = await css(page.locator(".ac-type-test p"), "fontFamily");
    assert.equal(titleFont === bodyFont, mode !== "mixed");
  }
  await tap("小字");
  assert.equal(await css(label, "fontSize"), "11.05px");
  assert.equal(await css(dockLabel, "fontSize"), "11.05px");
  await set("圖文間距", 8);
  assert.equal(await css(icon, "rowGap"), "8px");
  await tap("儲存");
  await page.locator(".appearance-editor").waitFor({ state: "detached" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await enter();
  await page.locator(".phone-wallpaper[data-custom]").waitFor();
  await tile.locator(".icon-skin-layer").waitFor();
  await noPlate();
  assert.equal(await css(label, "fontSize"), "11.05px");
  assert.equal(await css(icon, "rowGap"), "8px");
  // Confirm that another app inherits the same typography without changing its own layout.
  await page.locator('[data-flip-id="icon:settings"]').click();
  const settings = page.locator(".settings-shell");
  await settings.waitFor();
  assert.match(await css(settings.locator(".page-title"), "fontFamily"), /Lora/);
  assert.match(await css(settings.locator(".page-body"), "fontFamily"), /Lora/);
  assert.equal(await css(settings.locator(".page-title"), "fontSize"), "16.15px");
  await settings.locator(".page-back-btn").click();
  await page.locator('[data-flip-id="icon:theme"]').click();
  await page.getByText("文字與介面", { exact: true }).click();
  assert.equal(await button("明體").getAttribute("aria-pressed"), "true");
  await tap("重設文字縮放");
  assert.equal(await css(label, "fontSize"), "13px");
  assert.equal(await css(icon, "rowGap"), "8px");
  console.log("外觀驗收通過，涵蓋兩個入口、20 種圖示組合、透明度、圖片、桌布、字體、單項重設與重新整理。");
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  try { await verify(browser); } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
