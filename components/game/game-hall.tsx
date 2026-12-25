"use client";

import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { Bookmark, ChevronLeft, ChevronRight, Heart, Play, Search } from "lucide-react";
import type { GameTemplate } from "@/lib/game-types";
import { GameCase } from "./game-case";

export type HallEntry = {
  template: GameTemplate;
  /** 名字下面那行：類別、玩過幾次 */
  meta: string[];
  installed: boolean;
  primaryLabel: string;
  author: string;
};

const MAX_DOTS = 7;

function calmMotion(node: Element): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches || Boolean(node.closest('[data-ui-motion="off"]'));
}

export function GameCategoryTabs({ categories, value, onChange }: {
  categories: string[];
  value: string;
  onChange: (category: string) => void;
}) {
  return (
    <div className="gh-tabs" aria-label="遊戲分類" style={{ "--at": Math.max(0, categories.indexOf(value)), "--count": categories.length } as React.CSSProperties}>
      {categories.map(category => (
        <button key={category} type="button" aria-pressed={value === category} onClick={() => onChange(category)}>{category}</button>
      ))}
    </div>
  );
}

/** 大廳：一次一個卡匣，左右換片 */
export function GameCarousel({ entries, currentId, emptyText, emptyAction, onCurrentChange, onOpen, onPrimary, onToggleSaved }: {
  entries: HallEntry[];
  currentId: string | null;
  emptyText: string;
  emptyAction?: ReactNode;
  onCurrentChange: (id: string) => void;
  onOpen: (template: GameTemplate) => void;
  onPrimary: (template: GameTemplate) => void;
  onToggleSaved: (template: GameTemplate) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef(0);
  const index = Math.max(0, entries.findIndex(entry => entry.template.id === currentId));
  const current = entries[index];
  const count = entries.length;
  const listKey = entries.map(entry => entry.template.id).join("\n");

  // 清單換了（分類、同步）或從詳情回來：直接停在目前這一款，不要滑一大段
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    // 同一款在新分類裡的位置可能不同，移除滑動留下的傾角和透明度。
    for (const button of track.querySelectorAll<HTMLElement>(".gh-slide-case")) {
      button.style.removeProperty("transform");
      button.style.removeProperty("opacity");
    }
    track.scrollLeft = index * track.clientWidth;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listKey]);
  useEffect(() => () => cancelAnimationFrame(frameRef.current), []);
  // 轉向或改視窗大小：寬度變了，重新對齊
  const indexRef = useRef(index);
  useEffect(() => { indexRef.current = index; }, [index]);
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return undefined;
    let width = track.clientWidth;
    const observer = new ResizeObserver(() => {
      if (track.clientWidth === width) return;
      width = track.clientWidth;
      track.scrollLeft = indexRef.current * width;
    });
    observer.observe(track);
    return () => observer.disconnect();
  }, [count === 0]);

  const handleScroll = () => {
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0;
      const track = trackRef.current;
      if (!track || track.clientWidth === 0) return;
      const at = track.scrollLeft / track.clientWidth;
      const calm = calmMotion(track);
      for (let i = Math.max(0, Math.floor(at) - 1); i <= Math.min(count - 1, Math.ceil(at) + 1); i += 1) {
        const node = track.children[i]?.firstElementChild;
        if (!(node instanceof HTMLElement)) continue;
        const away = Math.max(-1, Math.min(1, i - at));
        node.style.transform = calm || Math.abs(away) < .001 ? "" : `perspective(1100px) rotateY(${(-away * 14).toFixed(2)}deg) scale(${(1 - Math.abs(away) * .1).toFixed(3)})`;
        node.style.opacity = String(1 - Math.abs(away) * .55);
      }
      const next = entries[Math.max(0, Math.min(count - 1, Math.round(at)))];
      if (next && next.template.id !== current?.template.id) onCurrentChange(next.template.id);
    });
  };

  const step = (delta: number) => {
    const track = trackRef.current;
    if (!track || count < 2) return;
    const target = Math.round(track.scrollLeft / track.clientWidth) + delta;
    const wrapped = (target + count) % count;
    const left = wrapped * track.clientWidth;
    if (wrapped === target && !calmMotion(track)) {
      track.scrollTo({ left, behavior: "smooth" });
      return;
    }
    // 頭尾相接時淡入，減少動態時直接定位。
    track.scrollTo({ left, behavior: "instant" });
    if (!calmMotion(track)) track.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: "ease-out" });
  };

  if (!current) {
    return (
      <section className="gh-hall" aria-label="遊戲大廳">
        <div className="gh-stage">
          <div className="gh-blank">
            <GameCase template={null} />
            <div role="status">
              <p>{emptyText}</p>
              {emptyAction}
            </div>
          </div>
        </div>
        <div className="gh-info" aria-hidden="true" />
      </section>
    );
  }

  const dotStart = Math.max(0, Math.min(count - MAX_DOTS, index - (MAX_DOTS >> 1)));
  const dots = entries.slice(dotStart, dotStart + MAX_DOTS);
  return (
    <section className="gh-hall" aria-label="遊戲大廳">
      <div className="gh-stage">
        <div className="gh-track" ref={trackRef} onScroll={handleScroll}>
          {entries.map((entry, i) => (
            <div key={entry.template.id} className="gh-slide" aria-hidden={i !== index}>
              {Math.abs(i - index) <= 2 ? (
                <button type="button" className="gh-slide-case" tabIndex={i === index ? 0 : -1} aria-label={`${entry.template.title} 遊戲詳情`} onClick={() => onOpen(entry.template)}>
                  <GameCase template={entry.template} eager={Math.abs(i - index) <= 1} />
                </button>
              ) : null}
            </div>
          ))}
        </div>
        {count > 1 ? (
          <>
            <button type="button" className="gh-step" data-side="prev" aria-label="上一款" onClick={() => step(-1)}><ChevronLeft size={16} /></button>
            <button type="button" className="gh-step" data-side="next" aria-label="下一款" onClick={() => step(1)}><ChevronRight size={16} /></button>
          </>
        ) : null}
      </div>
      <div className="gh-dots" role="img" aria-label={`第 ${index + 1} 款，共 ${count} 款`}>
        {count > 1 ? dots.map((entry, i) => {
          const at = dotStart + i;
          const more = (i === 0 && dotStart > 0) || (i === dots.length - 1 && dotStart + MAX_DOTS < count);
          return <i key={entry.template.id} data-on={at === index ? "" : undefined} data-more={more ? "" : undefined} />;
        }) : null}
      </div>
      <div className="gh-info" aria-live="polite">
        <div className="gh-info-main" key={current.template.id}>
          <h2>{current.template.title}</h2>
          <p>{current.meta.join("　·　")}</p>
        </div>
        <button type="button" className="gh-pill" onClick={() => onPrimary(current.template)}>
          <span>{current.installed ? <Play size={11} fill="currentColor" strokeWidth={0} /> : null}{current.primaryLabel}</span>
        </button>
        <button type="button" className="gh-more" onClick={() => onOpen(current.template)}>遊戲詳情<ChevronRight size={13} /></button>
        <button
          type="button"
          className="gh-save"
          aria-label={current.installed ? "從收藏櫃移除" : "加入小櫃"}
          aria-pressed={current.installed}
          onClick={() => onToggleSaved(current.template)}
        >
          <Bookmark size={19} fill={current.installed ? "currentColor" : "none"} />
        </button>
      </div>
    </section>
  );
}

/** 全部遊戲：搜尋、分類、一次看很多款 */
export function GameBrowse({ entries, summary, search, autoFocus, emptyText, tabs, onSearch, onSubmit, onOpen }: {
  entries: HallEntry[];
  summary: string;
  search: string;
  autoFocus: boolean;
  emptyText: string;
  tabs: ReactNode;
  onSearch: (value: string) => void;
  onSubmit: () => void;
  onOpen: (template: GameTemplate) => void;
}) {
  return (
    <section className="gh-browse">
      <div className="gh-search">
        <input aria-label="搜尋遊戲、作者或標籤" value={search} placeholder="搜尋遊戲、作者或標籤" autoFocus={autoFocus} onChange={event => onSearch(event.target.value)} />
        <button type="button" aria-label="搜尋遊戲" onClick={onSubmit}><Search size={18} /></button>
      </div>
      {tabs}
      <div className="gh-browse-head"><h2>今日推薦</h2><span aria-live="polite">{summary}</span></div>
      {entries.length === 0 ? <p className="gh-browse-empty">{emptyText}</p> : (
        <div className="gh-grid">
          {entries.map(({ template, meta, installed, author }) => (
            <button key={template.id} type="button" className="gh-grid-item" onClick={() => onOpen(template)}>
              <GameCase template={template} />
              <strong>{template.title}</strong>
              <span>{meta.join(" · ")}</span>
              <span className="gh-grid-foot">
                <em>@{author}</em>
                <i><Heart size={11} />{template.likeCount}</i>
                <i><Bookmark size={11} fill={installed ? "currentColor" : "none"} />{template.favoriteCount}</i>
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
