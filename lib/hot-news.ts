// lib/hot-news.ts — 台灣熱點日報：型別、抓取、快取。
// 內容來自台灣媒體公開 RSS（中央社、自由時報、ETtoday、Google 新聞台灣版），
// 由 app/api/hot-news 在伺服器端合併；客戶端只顯示標題＋摘要＋來源＋連結。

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

export function loadCachedDigest(): HotNewsDigest | null {
  try {
    const raw = kvGet(DIGEST_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as HotNewsDigest;
    if (!parsed || !Array.isArray(parsed.items)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveCachedDigest(digest: HotNewsDigest): void {
  kvSet(DIGEST_KEY, JSON.stringify(digest));
}

export async function fetchHotNewsDigest(): Promise<HotNewsDigest> {
  const res = await fetch("/api/hot-news", { method: "GET" });
  if (!res.ok) throw new Error(`熱點日報讀取失敗：HTTP ${res.status}`);
  const data = (await res.json()) as HotNewsDigest;
  if (!data || !Array.isArray(data.items)) throw new Error("熱點日報回傳格式不正確");
  saveCachedDigest(data);
  return data;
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
