// components/hotnews/hot-news-app.tsx — 台灣熱點日報 App（唯讀）。
// 內容來自台灣媒體公開 RSS（中央社、自由時報、ETtoday、Google 新聞台灣版），
// 每天抓最近 24 小時前 20 則；只顯示標題＋摘要＋來源＋連結，不全文轉載。
// 「多家報導」表示同一則新聞同時出現在 2 個以上來源。
// 第一則印在報紙上，其餘排在下面；報紙會跟著字變長，標題再長都印得下。
"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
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

function clock(iso: string) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return [at.getHours(), at.getMinutes()].map(n => String(n).padStart(2, "0")).join(":");
}

// 全形字佔一格，英數約半格。長標題仍可完整換行，並跟著使用者的字級放大。
function headlineSize(title: string) {
  const units = Array.from(title).reduce((sum, char) => sum + (char.charCodeAt(0) < 128 ? .55 : 1), 0);
  return units <= 11 ? 27 : units <= 21 ? 25 : units <= 32 ? 23 : 20;
}

function Meta({ item, rank }: { item: HotNewsItem; rank?: number }) {
  const source = readableNewsText(item.sourceName);
  const time = rank ? hotNewsTimeAgo(item.pubDate) : clock(item.pubDate);
  return (
    <span className="hotnews-meta">
      {rank && <span>第{rank}則</span>}
      {source && <span>{source}</span>}
      {time && <time dateTime={item.pubDate} title={hotNewsTimeAgo(item.pubDate)}>{time}</time>}
      {item.multiSource && <span>多家報導</span>}
    </span>
  );
}

// 只在紙面上拆段，不改 RSS 原文。短摘要保留一段，長摘要分出導言與結語。
function Summary({ text }: { text: string }) {
  const sentences = text.split(/(?<=[。！？])(?=.)/u);
  const blocks = text.length > 52 && sentences.length > 2
    ? [sentences[0], sentences.slice(1, -1).join(""), sentences[sentences.length - 1]]
    : [text];
  return (
    <div className="hotnews-summary" data-long={text.length > 95 || undefined}>
      {blocks.map((block, i) => <p key={i}>{block}</p>)}
    </div>
  );
}

function NewsRow({ item, rank }: { item: HotNewsItem; rank: number }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const title = readableNewsText(item.title) || "閱讀原文";
  const text = readableNewsText(item.description);
  const time = clock(item.pubDate);
  return (
    <li className="hotnews-item" value={rank}>
      <a href={item.link} target="_blank" rel="noreferrer" className="hotnews-link" onClick={() => recordHotNewsRead(item)}>
        {time ? <time dateTime={item.pubDate}>{time}</time> : <span>{String(rank).padStart(2, "0")}</span>}
        <span className="hotnews-title">{title}</span>
      </a>
      <button
        type="button"
        className="hotnews-details"
        aria-controls={id}
        aria-expanded={expanded}
        aria-label={`${expanded ? "收合" : "展開"}摘要與來源，${title}`}
        onClick={() => setExpanded(!expanded)}
      >
        <ChevronRight size={16} strokeWidth={1.2} aria-hidden="true" />
      </button>
      <div id={id} hidden={!expanded} className="hotnews-desc">
        {text && <p>{text}</p>}
        <Meta item={item} rank={rank} />
      </div>
    </li>
  );
}

const sections = ["即時", "熱門", "生活"] as const;
// RSS 沒有分類與點閱數。「熱門」看多家報導，「生活」只比對標題，保留原本順序與排名。
const everyday = /生活|天氣|氣溫|氣象|降雨|交通|台鐵|臺鐵|高鐵|列車|公車|捷運|通勤|票價|旅遊|觀光|健康|醫療|食品|美食|消費|教育|親子|寵物|文化|書店|美術館|展覽|影展|步道|公園|市集|連假|週末/;

function Bulletin({ digest }: { digest: HotNewsDigest }) {
  const [section, setSection] = useState<typeof sections[number]>("即時");
  const updated = clock(digest.updatedAt);
  const rows = digest.items.slice(1).map((item, i) => ({ item, rank: i + 2 })).filter(({ item }) => {
    if (section === "熱門") return item.multiSource;
    if (section === "生活") return everyday.test(readableNewsText(item.title));
    return true;
  });
  return (
    <section className="hotnews-bulletin" aria-label="最新排行">
      <div className="hotnews-edition">
        <div role="group" aria-label="新聞分類" className="hotnews-filters">
          {sections.map(name => (
            <button key={name} type="button" aria-pressed={section === name} onClick={() => setSection(name)}>
              {name}
            </button>
          ))}
        </div>
        {updated && <time className="hotnews-updated" dateTime={digest.updatedAt} title={hotNewsTimeAgo(digest.updatedAt)}>更新於 {updated}</time>}
      </div>
      {rows.length ? (
        <ol key={section} className="hotnews-list motion-stack" aria-label={section}>
          {rows.map(({ item, rank }) => <NewsRow key={item.link} item={item} rank={rank} />)}
        </ol>
      ) : (
        <p className="hotnews-no-results" role="status">{section === "熱門" ? "目前沒有其他多家報導的新聞" : "目前沒有其他生活新聞"}</p>
      )}
      <p className="hotnews-count">最近 24 小時共 {digest.items.length} 則</p>
    </section>
  );
}

function Paper({ date, fill = "none", children }: { date: string; fill?: "none" | "some" | "full"; children: ReactNode }) {
  const print = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = print.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    // 紙張中段會伸長，左右紙角不移動。限制整版橫向位移，不讓長文斜出紙邊。
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (height > 0) el.style.setProperty("--paper-slant", `${Math.atan(Math.min(.13, width * .105 / height))}rad`);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="hotnews-paper" data-fill={fill}>
      <div className="hotnews-print" ref={print}>
        <div className="hotnews-masthead">
          <span className="hotnews-masthead-name">晨間快報</span>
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
        setError((err instanceof Error && readableNewsText(err.message)) || "熱點日報讀取失敗");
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
  const leadTitle = lead ? readableNewsText(lead.title) || "閱讀原文" : "";
  const leadText = lead ? readableNewsText(lead.description) : "";
  const date = paperDate(digest?.updatedAt);
  const retry = (
    <button type="button" className="hotnews-retry" disabled={loading} onClick={refresh}>
      再試一次<ChevronRight size={14} strokeWidth={1.3} aria-hidden="true" />
    </button>
  );

  return (
    <PageShell
      className="hotnews-page"
      title="熱點"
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
      <ArtBackdrop src="/art/hotnews/desk.webp" darkSrc="/art/hotnews/newspaper-dark.webp" tone="#ecebea" />
      <div className="hotnews-body">
        <div className="hotnews-notes" role="status">
          {error && digest ? <p className="hotnews-error-note">{error}（顯示上次抓到的內容）</p> : null}
          {loading && digest ? <p className="hotnews-loading-note">更新中…</p> : null}
        </div>

        {!lead && (
          <Paper date={date}>
            <p className="hotnews-notice" role="status" aria-busy={loading}>
              {error && !digest ? error : !digest || loading ? "正在整理今天的新聞…" : "最近 24 小時沒有新聞，請稍後再試。"}
            </p>
            {(digest || error) && <div className="hotnews-foot">{retry}</div>}
          </Paper>
        )}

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
              <h1 className="hotnews-headline" style={{ fontSize: `calc(${headlineSize(leadTitle)}px * var(--app-text-scale, 1))` }}>{leadTitle}</h1>
              {leadText && <Summary text={leadText} />}
              <span className="hotnews-foot">
                <Meta item={lead} />
                <span className="hotnews-more">閱讀全文<ChevronRight size={14} strokeWidth={1.3} aria-hidden="true" /></span>
              </span>
            </Paper>
          </a>
        ) : null}

        {digest && items.length > 1 && <Bulletin digest={digest} />}
      </div>
    </PageShell>
  );
}
