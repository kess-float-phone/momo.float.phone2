// components/hotnews/hot-news-app.tsx — 台灣熱點日報 App（唯讀）。
// 內容來自台灣媒體公開 RSS（中央社、自由時報、ETtoday、Google 新聞台灣版），
// 每天抓最近 24 小時前 20 則；只顯示標題＋摘要＋來源＋連結，不全文轉載。
// 「多家報導」表示同一則新聞同時出現在 2 個以上來源。
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, Newspaper, RefreshCw } from "lucide-react";
import { PageShell } from "@/components/ui/page-shell";
import { recordHotNewsRead } from "@/lib/cross-app-timeline";
import {
  fetchHotNewsDigest,
  hotNewsTimeAgo,
  loadCachedDigest,
  type HotNewsDigest,
} from "@/lib/hot-news";

export function HotNewsApp({ onClose }: { onClose: () => void }) {
  const [digest, setDigest] = useState<HotNewsDigest | null>(() => loadCachedDigest());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchHotNewsDigest();
      if (mountedRef.current) setDigest(data);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : "熱點日報讀取失敗");
      }
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return (
    <PageShell
      className="hotnews-app"
      title="熱點日報"
      onBack={onClose}
      rightAction={
        <button
          type="button"
          className="hotnews-icon-btn"
          onClick={refresh}
          disabled={loading}
          aria-label="重新整理"
        >
          <RefreshCw size={19} className={loading ? "hotnews-spin" : undefined} />
        </button>
      }
    >
      <div className="hotnews-body">
        <div role="status">
          {digest && (
            <div className="hotnews-edition">
              <h1>最新排行</h1>
              <span className="hotnews-rule" aria-hidden="true" />
              <p className="hotnews-updated">
                {digest.updatedAt ? `更新於 ${hotNewsTimeAgo(digest.updatedAt)}` : ""}
                {digest.items.length > 0 ? ` · 最近 24 小時 ${digest.items.length} 則` : ""}
              </p>
            </div>
          )}
          {error && digest ? <p className="hotnews-error-note">{error}（顯示上次抓到的內容）</p> : null}
          {loading && digest ? <p className="hotnews-loading-note">更新中…</p> : null}
        </div>

        {!digest && !error ? (
          <div className="hotnews-empty" aria-busy={loading}>
            <Newspaper size={28} />
            <p>正在抓今天的新聞…</p>
          </div>
        ) : null}

        {error && !digest ? (
          <div className="hotnews-empty">
            <Newspaper size={28} />
            <p>{error}</p>
            <button type="button" className="hotnews-retry" onClick={refresh}>
              再試一次
            </button>
          </div>
        ) : null}

        {digest && digest.items.length === 0 ? (
          <div className="hotnews-empty">
            <Newspaper size={28} />
            <p>最近 24 小時沒有抓到新聞，請稍後再試。</p>
            <button type="button" className="hotnews-retry" onClick={refresh}>
              再試一次
            </button>
          </div>
        ) : null}

        <ul className="hotnews-list">
          {(digest?.items ?? []).map((item, index) => (
            <li key={`${item.source}:${item.link}`} className="hotnews-item">
              <a href={item.link} target="_blank" rel="noreferrer" className="hotnews-link" onClick={() => recordHotNewsRead(item)}>
                <span className="hotnews-rank">{String(index + 1).padStart(2, "0")}</span>
                <span className="hotnews-meta">
                  <span>{item.sourceName}</span>
                  <span>{hotNewsTimeAgo(item.pubDate)}</span>
                  {item.multiSource ? <span className="hotnews-multi">多家報導</span> : null}
                  <ExternalLink size={15} aria-label="開啟原文" />
                </span>
                <span className="hotnews-title">{item.title}</span>
                {item.description ? <span className="hotnews-desc">{item.description}</span> : null}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </PageShell>
  );
}
