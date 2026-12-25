// lib/hot-news.ts — 台灣熱點日報：型別、抓取、快取。
// 內容來自台灣媒體公開 RSS（中央社、自由時報、ETtoday、Google 新聞台灣版），
// 由 app/api/hot-news 在伺服器端合併；客戶端只顯示標題＋摘要＋來源＋連結。

import { cleanFeedSummary, cleanFeedText, safeNewsLink } from "./hot-news-text";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export type HotNewsItem = {
  title: string;
  description: string;
  link: string;
  source: string;
  sourceName: string;
  pubDate: string;
  /** 是否同時出現在 2 個以上來源（多家報導） */
  multiSource: boolean;
};

export type HotNewsDigest = {
  updatedAt: string;
  items: HotNewsItem[];
};

const DIGEST_KEY = "ai_phone_hot_news_digest_v1";

registerKvMigration(DIGEST_KEY);

const FETCH_TIMEOUT_MS = 70_000;

/** 缺欄位、型別不對的那幾則拿掉或補空，不讓一則壞資料弄壞整頁；手機裡舊的一份也順便洗乾淨。 */
export function normalizeDigest(data: unknown): HotNewsDigest | null {
  const raw = data && typeof data === "object" ? data as Record<string, unknown> : null;
  if (!raw || !Array.isArray(raw.items)) return null;
  const text = (value: unknown) => typeof value === "string" ? value : "";
  const items = raw.items.flatMap((entry): HotNewsItem[] => {
    const item = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
    const title = cleanFeedText(item.title);
    const link = safeNewsLink(item.link);
    if (!title || !link) return [];
    return [{
      title,
      link,
      description: cleanFeedSummary(item.description, title),
      source: text(item.source),
      sourceName: text(item.sourceName),
      pubDate: text(item.pubDate),
      multiSource: item.multiSource === true,
    }];
  });
  return { updatedAt: text(raw.updatedAt), items };
}

export function loadCachedDigest(): HotNewsDigest | null {
  try {
    const raw = kvGet(DIGEST_KEY);
    if (!raw) return null;
    return normalizeDigest(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveCachedDigest(digest: HotNewsDigest): void {
  kvSet(DIGEST_KEY, JSON.stringify(digest));
}

export async function fetchHotNewsDigest(): Promise<HotNewsDigest> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  let res: Response;
  let data: unknown;
  try {
    res = await fetch("/api/hot-news", { method: "GET", signal: controller.signal });
    data = await res.json().catch(() => null);
  } catch {
    throw new Error(controller.signal.aborted ? "等太久沒有回應，再試一次" : "連不上，先看網路再試一次");
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    const reason = (data as { error?: unknown } | null)?.error;
    throw new Error(typeof reason === "string" && reason ? reason : `熱點日報讀取失敗（${res.status}），等一下再試`);
  }
  const digest = normalizeDigest(data);
  if (!digest) throw new Error("熱點日報回傳的內容不完整，再試一次");
  saveCachedDigest(digest);
  return digest;
}

/** 「幾分鐘前／幾小時前」，繁體中文。 */
export function hotNewsTimeAgo(iso: string, nowMs = Date.now()): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const diffMin = Math.max(0, Math.floor((nowMs - ts) / 60000));
  if (diffMin < 1) return "剛剛";
  if (diffMin < 60) return `${diffMin} 分鐘前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小時前`;
  return `${Math.floor(diffHour / 24)} 天前`;
}
