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
              <div>
                <h1>最新排行</h1>
                <p className="hotnews-updated">
                  {digest.updatedAt ? `更新於 ${hotNewsTimeAgo(digest.updatedAt)}` : ""}
                  {digest.items.length > 0 ? ` · 最近 24 小時 ${digest.items.length} 則` : ""}
                </p>
              </div>
              <svg viewBox="0 0 120 82" aria-hidden="true" fill="none">
                <ellipse cx="59" cy="71" rx="42" ry="6" fill="var(--ui-iris)" opacity=".25" />
                <circle cx="48" cy="36" r="32" fill="var(--ui-sky)" opacity=".2" />
                <g transform="rotate(-10 55 45)">
                  <path d="M25 25h82v35q0 9-9 9H27z" fill="#797aca" />
                  <path d="M18 14h76v46q0 8 6 9H27q-9 0-9-9z" fill="#eff4ff"/>
                  <path d="M26 23h59" stroke="#415891" strokeWidth="5"/>
                  <path fill="#9cb9fa" d="M26 32h26v20H26z"/>
                  <path fill="#627ac5" d="m26 52 10-14 7 7 5-4 4 11z"/>
                  <path d="M58 34h27M58 42h27M58 50h18M26 59h59" stroke="#879ac9" strokeWidth="3"/>
                </g>
                <circle cx="91" cy="16" r="8" fill="var(--ui-apricot)"/>
                <path d="M91 3a13 13 0 0 1 13 13M4 46h8M8 42v8" stroke="var(--ui-iris)" strokeWidth="2" strokeLinecap="round"/>
              </svg>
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

        <ul className="hotnews-list motion-stack">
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
