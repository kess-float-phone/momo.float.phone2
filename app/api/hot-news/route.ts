// app/api/hot-news/route.ts — 台灣熱點日報：
// 伺服器端抓取台灣媒體的公開 RSS（免 key、免代理），合併去重、按時間排序，
// 回傳最近 24 小時前 20 則。只顯示標題＋摘要＋來源＋連結，不全文轉載。
// 來源（皆為公開 RSS，個人／非商業使用、註明來源）：
//   中央社 CNA（政治、社會）、自由時報 LTN（全部）、ETtoday（即時）、Google 新聞台灣版。
// 不用上游公共代理 proxy.friedsully.com；Brave News 需 key＋綁卡，不作主幹。
// 每個 feed 先取最新 5 則再合併：自由時報發文頻率最高，若直接取全部最新
// 20 則會把其他來源完全擠掉（2026-12-19 實測 20/20 都是自由時報）。

import { NextResponse } from "next/server";

export const maxDuration = 60;

type HotNewsItem = {
  title: string;
  description: string;
  link: string;
  source: string;
  sourceName: string;
  pubDate: string;
  multiSource: boolean;
};

type FeedSource = {
  id: string;
  name: string;
  url: string;
};

const FEEDS: FeedSource[] = [
  { id: "cna-politics", name: "中央社", url: "https://rss.cna.com.tw/rsscna/rss/politics.xml" },
  { id: "cna-social", name: "中央社", url: "https://rss.cna.com.tw/rsscna/rss/social.xml" },
  { id: "ltn-all", name: "自由時報", url: "https://news.ltn.com.tw/rss/all.xml" },
  { id: "ettoday", name: "ETtoday", url: "https://feeds.feedburner.com/ettoday/realtime" },
  { id: "googlenews-tw", name: "Google 新聞", url: "https://news.google.com/rss?hl=zh-TW&gl=TW&ceid=TW:zh-Hant" },
];

const FETCH_TIMEOUT_MS = 10000;
const MAX_ITEMS = 20;
const PER_SOURCE_MAX = 5;
const WINDOW_HOURS = 24;
const CACHE_TTL_MS = 30 * 60 * 1000;

let cached: { at: number; data: { updatedAt: string; items: HotNewsItem[] } } | null = null;

function stripCdata(value: string): string {
  return value.replace(/<!\[CDATA\[(.*?)\]\]>/gs, "$1").trim();
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .trim();
}

function stripTags(value: string): string {
  return decodeEntities(value.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

function pickTag(block: string, tag: string): string | null {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = block.match(re);
  if (!m) return null;
  return stripCdata(m[1]);
}

type RawItem = { title: string; link: string; description: string; pubDate: string | null };

function parseRss(xml: string): RawItem[] {
  const items: RawItem[] = [];
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) ?? [];
  for (const block of blocks) {
    const titleRaw = pickTag(block, "title");
    const linkRaw = pickTag(block, "link");
    if (!titleRaw || !linkRaw) continue;
    const title = decodeEntities(stripCdata(titleRaw));
    const link = stripCdata(linkRaw);
    if (!title || !link) continue;
    const descRaw = pickTag(block, "description") ?? "";
    const pubRaw = pickTag(block, "pubDate") ?? pickTag(block, "dc:date") ?? null;
    items.push({
      title,
      link,
      description: stripTags(descRaw).slice(0, 160),
      pubDate: pubRaw ? stripCdata(pubRaw) : null,
    });
  }
  return items;
}

function normalizeTitle(title: string): string {
  return title.toLowerCase().replace(/[\s\p{P}]/gu, "");
}

async function fetchFeed(feed: FeedSource): Promise<RawItem[]> {
  const res = await fetch(feed.url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { "User-Agent": "Mozilla/5.0 (compatible; FloatHotNews/1.0)" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const xml = await res.text();
  return parseRss(xml);
}

export async function GET() {
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return NextResponse.json(cached.data);
  }

  const now = Date.now();
  const cutoff = now - WINDOW_HOURS * 60 * 60 * 1000;
  const byKey = new Map<string, HotNewsItem & { sourceIds: Set<string>; ts: number }>();

  const results = await Promise.allSettled(FEEDS.map((feed) => fetchFeed(feed)));
  results.forEach((result, i) => {
    if (result.status !== "fulfilled") return;
    const feed = FEEDS[i];
    for (const raw of result.value) {
      if (!raw.pubDate) continue;
      const ts = Date.parse(raw.pubDate);
      if (Number.isNaN(ts) || ts < cutoff || ts > now + 60 * 60 * 1000) continue;
      const key = normalizeTitle(raw.title) || raw.link;
      const existing = byKey.get(key);
      if (existing) {
        existing.sourceIds.add(feed.id);
        existing.multiSource = existing.sourceIds.size > 1;
        continue;
      }
      byKey.set(key, {
        title: raw.title,
        description: raw.description,
        link: raw.link,
        source: feed.id,
        sourceName: feed.name,
        pubDate: new Date(ts).toISOString(),
        multiSource: false,
        sourceIds: new Set([feed.id]),
        ts,
      });
    }
  });

  // 先按 feed 分組、每組取最新 PER_SOURCE_MAX 則，再合併排序取前 20 則。
  // 直接取全部最新 20 則時，發文最頻繁的來源（自由時報）會把其他來源
  // 完全擠掉；先分組限量，每個來源都保證有位置。去重（multiSource）
  // 在分組限量之前已算好，不受影響。
  const bySource = new Map<string, (HotNewsItem & { sourceIds: Set<string>; ts: number })[]>();
  for (const item of byKey.values()) {
    const list = bySource.get(item.source) ?? [];
    list.push(item);
    bySource.set(item.source, list);
  }
  const capped: (HotNewsItem & { sourceIds: Set<string>; ts: number })[] = [];
  for (const list of bySource.values()) {
    list.sort((a, b) => b.ts - a.ts);
    capped.push(...list.slice(0, PER_SOURCE_MAX));
  }

  const items: HotNewsItem[] = capped
    .sort((a, b) => b.ts - a.ts)
    .slice(0, MAX_ITEMS)
    .map(({ sourceIds: _ids, ts: _ts, ...item }) => item);

  const data = { updatedAt: new Date(now).toISOString(), items };
  cached = { at: now, data };
  return NextResponse.json(data);
}
