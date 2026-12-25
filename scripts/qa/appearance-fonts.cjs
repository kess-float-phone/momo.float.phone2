// Cold-cache test for the real heading rules. Run next dev or next start first.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "../..");
const url = "http://127.0.0.1:" + Number(process.argv[2] || 3000);
const samples = "蔣飛、張鵬、林曳、周廷南、程思思";
const read = name => fs.readFileSync(path.join(root, "styles", name), "utf8");

async function measure(browser, mode, expected) {
  const page = await browser.newPage({ locale: "zh-TW", serviceWorkers: "block" });
  const session = await page.context().newCDPSession(page);
  await session.send("DOM.enable");
  await session.send("CSS.enable");
  await session.send("Network.enable");
  await session.send("Network.setCacheDisabled", { cacheDisabled: true });
  const css = read("atelier-type.css").replace('@import "./atelier-tc.css";', read("atelier-tc.css"));
  // Only the fixture is intercepted. Fonts come from the running web server.
  await page.route(url + "/__font_probe", route => route.fulfill({
    contentType: "text/html; charset=utf-8",
    body: `<!DOCTYPE html><html lang="zh-Hant"><style>${css}</style>
      <div class="phone-shell" data-type-mode="${mode}"><h1 class="page-title">${samples}</h1></div></html>`,
  }));
  await page.goto(url + "/__font_probe");
  await page.evaluate(() => document.fonts.ready);
  const files = await page.evaluate(() => performance.getEntriesByType("resource")
    .filter(e => e.name.includes("/fonts/")).map(e => [new URL(e.name).pathname, e.encodedBodySize]));
  const { root: doc } = await session.send("DOM.getDocument");
  const { nodeId } = await session.send("DOM.querySelector", { nodeId: doc.nodeId, selector: "h1" });
  const { fonts } = await session.send("CSS.getPlatformFontsForNode", { nodeId });
  console.log(mode, samples, files, fonts.map(f => [f.postScriptName, f.glyphCount]));
  assert.equal(fonts.length, 1);
  assert.ok(fonts[0].isCustomFont);
  assert.equal(fonts[0].glyphCount, samples.length);
  const tc = files.filter(([name]) => name.includes("/tc/"));
  assert.deepEqual(tc.map(([name]) => name), ["/fonts/atelier/tc/" + expected]);
  for (const [name, size] of files) {
    assert.equal(size, fs.statSync(path.join(root, "public", name)).size);
    assert.ok(size > 0 && size <= 150000);
  }
  await page.close();
}

(async () => {
  const folder = path.join(root, "public/fonts/atelier/tc");
  const shards = fs.readdirSync(folder).filter(file => file.endsWith(".woff2"));
  assert.ok(shards.length);
  for (const file of shards) assert.ok(fs.statSync(path.join(folder, file)).size <= 150000, file);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  try {
    await measure(browser, "mixed", "serif-000.woff2");
    await measure(browser, "sans", "sans-000.woff2");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
