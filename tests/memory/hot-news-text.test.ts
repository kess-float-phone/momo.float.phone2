// 熱點日報：摘要不露原始碼、壞資料不弄壞整頁、抓不到時留住上次那份（樣本寫死，不連外）
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { cleanFeedSummary, cleanFeedText, readableNewsText, safeNewsLink } from "../../lib/hot-news-text";
import { fetchHotNewsDigest, loadCachedDigest, normalizeDigest } from "../../lib/hot-news";
import { GET } from "../../app/api/hot-news/route";

const LONG = "https://news.google.com/rss/articles/CBMiYWh0dHBzOi8vd3d3LmV4YW1wbGUuY29tL25ld3MvMTIzNDU2Nzg5MDEyMzQ1Njc4OTA?oc=5";
const GOOGLE_ONE = `&lt;a href="${LONG}" target="_blank"&gt;捷運新線明年通車&lt;/a&gt;&amp;nbsp;&amp;nbsp;&lt;font color="#6f6f6f"&gt;中央社&lt;/font&gt;`;
const GOOGLE_LIST = `<ol><li><a href="${LONG}" target="_blank">捷運新線明年通車</a>&nbsp;&nbsp;<font color="#6f6f6f">中央社</font></li><li><a href="${LONG}" target="_blank">沿線房價先漲</a>&nbsp;&nbsp;<font color="#6f6f6f">經濟日報</font></li></ol>`;
const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const dirty = /[<>]|&\w+;|&#|%[0-9A-F]{2}|https?:|href|CBMi/;

test("Google 新聞編碼過的摘要：不露標籤和網址；跟標題重複就不顯示", () => {
  assert.equal(cleanFeedText(GOOGLE_ONE), "捷運新線明年通車 中央社");
  assert.equal(cleanFeedSummary(GOOGLE_ONE, "捷運新線明年通車 - 中央社"), "");
  for (const raw of [GOOGLE_LIST, escape(GOOGLE_LIST), escape(escape(GOOGLE_LIST)), `<![CDATA[${GOOGLE_LIST}]]>`]) {
    const out = cleanFeedSummary(raw, "捷運新線明年通車 - 中央社");
    assert.equal(out, "沿線房價先漲 經濟日報");
    assert.doesNotMatch(out, dirty);
  }
});

test("被切斷的標籤、裸露長網址、%XX 編碼都清掉，正文留著", () => {
  assert.equal(cleanFeedText(GOOGLE_ONE.slice(0, 80)), "");
  assert.equal(cleanFeedText(`詳見 ${LONG} 全文`), "詳見 全文");
  assert.equal(cleanFeedText("%E5%8F%B0%E5%8C%97今天下雨"), "台北今天下雨");
  assert.equal(cleanFeedText("%E5%8F%B0%E5%8C今天下雨"), "今天下雨");
  assert.equal(cleanFeedText("營收成長 5%，股價 < 100 元 &#39;持平&#x27; A&amp;B"), "營收成長 5%，股價 < 100 元 '持平' A&B");
  assert.equal(cleanFeedText({} as unknown), "");
  assert.equal(safeNewsLink("https://a.tw/?x=1&amp;y=2"), "https://a.tw/?x=1&y=2");
  assert.equal(safeNewsLink("javascript:alert(1)"), "");
});

test("壞資料：少欄位、型別錯的只略過那幾則", () => {
  assert.equal(normalizeDigest(null), null);
  assert.equal(normalizeDigest({ items: {} }), null);
  const digest = normalizeDigest({ updatedAt: 3, items: [null, "x", { title: 1 }, { title: "只有標題" }, { title: "好的", link: "https://a.tw/1", description: GOOGLE_ONE, pubDate: 9 }] });
  assert.equal(digest?.items.length, 1);
  assert.equal(digest?.items[0].description, "捷運新線明年通車 中央社");
  assert.equal(digest?.items[0].pubDate, "");
});

test("抓不到、回的不是資料：說得出原因，上次那份還在", async () => {
  const reply = (body: string, status = 200) => { (globalThis as { fetch: unknown }).fetch = async () => new Response(body, { status }); };
  reply(JSON.stringify({ updatedAt: "2026-12-25T00:00:00Z", items: [{ title: "留著", link: "https://a.tw/1" }] }));
  assert.equal((await fetchHotNewsDigest()).items.length, 1);
  reply("<html>壞了</html>");
  await assert.rejects(fetchHotNewsDigest(), /不完整/);
  reply(JSON.stringify({ error: "新聞來源暫時都連不上，等一下再試" }), 502);
  await assert.rejects(fetchHotNewsDigest(), /都連不上/);
  (globalThis as { fetch: unknown }).fetch = async () => { throw new TypeError("Load failed"); };
  await assert.rejects(fetchHotNewsDigest(), /連不上/);
  assert.equal(loadCachedDigest()?.items[0].title, "留著");
});

test("伺服器：全部來源都連不上時回錯誤，不回空清單；連上就照常", async () => {
  (globalThis as { fetch: unknown }).fetch = async () => { throw new TypeError("fetch failed"); };
  assert.equal((await GET()).status, 502);
  const item = `<item><title>捷運新線明年通車 - 中央社</title><link>${LONG}</link><pubDate>${new Date().toUTCString()}</pubDate><description>${GOOGLE_ONE}</description></item>`;
  (globalThis as { fetch: unknown }).fetch = async (url: string) => String(url).includes("google") ? new Response(`<rss>${item}</rss>`) : new Response("x", { status: 500 });
  const data = await (await GET()).json() as { items: { description: string; link: string }[] };
  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].description, "");
  assert.equal(data.items[0].link, LONG);
});

test("顯示用：切一半的標籤、少分號的實體碼、沒寫 https 的網址都不露出來，正常的字不動", () => {
  const cases: [string, string][] = [
    [`" target="_blank">捷運新線明年通車</a>&nbsp;&nbsp;<font color="#6f6f6f">中央社`, "捷運新線明年通車 中央社"],
    [`<a href="${LONG}" target="_blank">捷運新線明年通車</a>`, "捷運新線明年通車"],
    ["捷運新線&nbsp中央社", "捷運新線 中央社"],
    ["捷運新線&bull;中央社", "捷運新線 中央社"],
    ["全文 news.example.com/rss/articles/CBMiYWh0?oc=5 請看", "全文 請看"],
    ["公告 news.example.org/%E5%8F%B0%E5%8C%97?g=1，明天生效", "公告，明天生效"],
    ["全文 news.example.org?from=feed 請看", "全文 請看"],
    [`捷運新線 ${"CBMi".repeat(20)}`, "捷運新線"],
    ["AT&T、R&D 與 abc.com 合作，股價 < 100 元，A/B 測試 24/7", "AT&T、R&D 與 abc.com 合作，股價 < 100 元，A/B 測試 24/7"],
  ];
  for (const [raw, want] of cases) assert.equal(readableNewsText(raw), want);
  assert.equal(readableNewsText(undefined), "");
  // 點開的網址和存檔的那份不經過這裡
  const digest = normalizeDigest({ updatedAt: "", items: [{ title: "捷運新線&bull;中央社", link: LONG }] });
  assert.equal(digest?.items[0].link, LONG);
  assert.equal(digest?.items[0].title, "捷運新線&bull;中央社");
});
