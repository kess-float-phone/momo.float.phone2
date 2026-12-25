// components/hotnews/hot-news-app.tsx — 台灣熱點日報 App（唯讀）。
// 內容來自台灣媒體公開 RSS（中央社、自由時報、ETtoday、Google 新聞台灣版），
// 每天抓最近 24 小時前 20 則；只顯示標題＋摘要＋來源＋連結，不全文轉載。
// 「多家報導」表示同一則新聞同時出現在 2 個以上來源。
// 第一則印在報紙上，其餘排在下面；報紙會跟著字變長，標題再長都印得下。
"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, RotateCw } from "lucide-react";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { PageShell } from "@/components/ui/page-shell";
import { recordHotNewsRead } from "@/lib/cross-app-timeline";
import {
  fetchHotNewsDigest,
  hotNewsTimeAgo,
  loadCachedDigest,
  type HotNewsDigest,
  type HotNewsItem,
} from "@/lib/hot-news";
import { readableNewsText } from "@/lib/hot-news-text";

/** 報紙上的日期：用這份日報更新的那一天 */
function paperDate(iso?: string): string {
  const at = iso ? new Date(iso) : new Date();
  if (Number.isNaN(at.getTime())) return "";
  return `${at.getMonth() + 1} 月 ${at.getDate()} 日　週${"日一二三四五六"[at.getDay()]}`;
}

/** 大標的字級：照字數分四級，英數算半個字 */
function headlineSize(title: string): "s" | "m" | "l" | "xl" {
  const width = Array.from(title).reduce((sum, char) => sum + (/[\u0000-\u00ff]/.test(char) ? .5 : 1), 0);
  return width <= 11 ? "s" : width <= 24 ? "m" : width <= 42 ? "l" : "xl";
}

function Meta({ item, rank }: { item: HotNewsItem; rank?: string }) {
  return (
    <span className="hotnews-meta">
      {rank ? <span>{rank}</span> : null}
      {item.sourceName ? <span>{item.sourceName}</span> : null}
      {hotNewsTimeAgo(item.pubDate) ? <span>{hotNewsTimeAgo(item.pubDate)}</span> : null}
      {item.multiSource ? <span className="hotnews-multi">多家報導</span> : null}
    </span>
  );
}

function Paper({ date, fill = "none", children }: { date: string; fill?: "none" | "some" | "full"; children: ReactNode }) {
  return (
    <div className="hotnews-paper" data-fill={fill}>
      <div className="hotnews-print">
        <div className="hotnews-masthead">
          <span className="hotnews-masthead-name">熱點日報</span>
          <i aria-hidden="true" />
          {date ? <span className="hotnews-masthead-date">{date}</span> : null}
        </div>
        {children}
      </div>
    </div>
  );
}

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

  const items = digest?.items ?? [];
  const lead = items[0];
  const leadTitle = lead ? readableNewsText(lead.title) || lead.title : "";
  const leadText = lead ? readableNewsText(lead.description) : "";
  const date = paperDate(digest?.updatedAt);
  const retry = (
    <button type="button" className="hotnews-retry" onClick={refresh}>
      再試一次<ChevronRight size={14} strokeWidth={1.3} aria-hidden="true" />
    </button>
  );

  return (
    <PageShell
      className="hotnews-page"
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
          <RotateCw size={18} strokeWidth={1.3} className={loading ? "hotnews-spin" : undefined} />
        </button>
      }
    >
      <ArtBackdrop src="/art/hotnews/desk.webp" tone="#ecebea" />
      <div className="hotnews-body">
        <div className="hotnews-notes" role="status">
          {error && digest ? <p className="hotnews-error-note">{error}（顯示上次抓到的內容）</p> : null}
          {loading && digest ? <p className="hotnews-loading-note">更新中…</p> : null}
        </div>

        {!digest && !error ? (
          <Paper date={date}>
            <p className="hotnews-notice" aria-busy={loading}>正在抓今天的新聞…</p>
          </Paper>
        ) : null}

        {error && !digest ? (
          <Paper date={date}>
            <p className="hotnews-notice">{error}</p>
            <div className="hotnews-foot">{retry}</div>
          </Paper>
        ) : null}

        {digest && !lead ? (
          <Paper date={date}>
            <p className="hotnews-notice">最近 24 小時沒有抓到新聞，請稍後再試。</p>
            <div className="hotnews-foot">{retry}</div>
          </Paper>
        ) : null}

        {lead ? (
          <a
            key={lead.link}
            href={lead.link}
            target="_blank"
            rel="noreferrer"
            className="hotnews-lead"
            onClick={() => recordHotNewsRead(lead)}
          >
            <Paper date={date} fill={!leadText ? "none" : leadText.length < 44 ? "some" : "full"}>
              <span className="hotnews-headline" data-size={headlineSize(leadTitle)}>{leadTitle}</span>
              {leadText ? <span className="hotnews-summary" data-long={leadText.length > 72 || undefined}>{leadText}</span> : null}
              <span className="hotnews-foot">
                <Meta item={lead} rank="01" />
                <span className="hotnews-more">閱讀全文<ChevronRight size={14} strokeWidth={1.3} aria-hidden="true" /></span>
              </span>
            </Paper>
          </a>
        ) : null}

        {digest ? (
          <div className="hotnews-edition">
            <h1>最新排行</h1>
            <p className="hotnews-updated">
              {digest.updatedAt ? `更新於 ${hotNewsTimeAgo(digest.updatedAt)}` : ""}
              {items.length > 0 ? ` · 最近 24 小時 ${items.length} 則` : ""}
            </p>
          </div>
        ) : null}

        {items.length > 1 ? (
          <ol className="hotnews-list" start={2}>
            {items.slice(1).map((item, index) => {
              const text = readableNewsText(item.description);
              return (
                <li key={`${index}:${item.link}`} className="hotnews-item">
                  <a href={item.link} target="_blank" rel="noreferrer" className="hotnews-link" onClick={() => recordHotNewsRead(item)}>
                    <span className="hotnews-rank">{String(index + 2).padStart(2, "0")}</span>
                    <span className="hotnews-text">
                      <span className="hotnews-title">{readableNewsText(item.title) || item.title}</span>
                      {text ? <span className="hotnews-desc">{text}</span> : null}
                      <Meta item={item} />
                    </span>
                    <ChevronRight size={16} strokeWidth={1.2} role="img" aria-label="開啟原文" />
                  </a>
                </li>
              );
            })}
          </ol>
        ) : null}
      </div>
    </PageShell>
  );
}
