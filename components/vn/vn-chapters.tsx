"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Plus, BookOpen } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import {
  createOrGetVnSession,
  startNewChapter,
  updateChapterSummary,
  loadVnMessagesForChapter,
} from "@/lib/vn-storage";
import { summarizeVnChapter } from "@/lib/vn-engine";

interface VnChaptersProps {
  characterId: string;
  onClose: () => void;
  onSelect: (chapterIndex: number) => void;
  vnTheme?: string;
}

export function VnChapters({ characterId, onClose, onSelect, vnTheme }: VnChaptersProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [, forceUpdate] = useState(0);
  const [summarizing, setSummarizing] = useState<number | null>(null);

  const character = useMemo(() => {
    return loadCharacters().find((c) => c.id === characterId);
  }, [characterId]);

  const session = useMemo(() => {
    return createOrGetVnSession(characterId);
  }, [characterId]);

  const chapters = session.chapters;

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  const lastChapter = chapters.length > 0 ? chapters[chapters.length - 1] : null;
  const canCreateNewChapter = !lastChapter || lastChapter.archived;

  const handleNewChapter = useCallback(() => {
    if (!canCreateNewChapter) return;
    const index = chapters.length;
    const title = `第${numberToChinese(index + 1)}章`;
    startNewChapter(session.id, title);
    forceUpdate((n) => n + 1);
    onSelect(index);
  }, [canCreateNewChapter, chapters.length, session.id, onSelect]);

  const handleSummarize = useCallback(async (chapterIndex: number) => {
    setSummarizing(chapterIndex);
    try {
      const messages = loadVnMessagesForChapter(session.id, chapterIndex);
      if (messages.length === 0) return;
      const summary = await summarizeVnChapter(characterId, messages);
      updateChapterSummary(session.id, chapterIndex, summary);
      forceUpdate((n) => n + 1);
    } catch (err) {
      console.error("VN chapter summarization failed:", err);
    } finally {
      setSummarizing(null);
    }
  }, [session.id, characterId]);

  const archivedCount = chapters.filter(ch => ch.archived).length;

  return (
    <div className="vnc-shell" data-vn-theme={vnTheme || "default"}>
      <style>{`
        .vnc-shell {
          position: absolute;
          inset: 0;
          background: var(--vn-bg);
          display: flex;
          flex-direction: column;
          overflow: hidden;
          font-family: "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", system-ui, sans-serif;
          -webkit-user-select: none;
          user-select: none;
        }

        /* ── Top Bar ── */
        .vnc-topbar {
          position: relative;
          z-index: 10;
          display: flex;
          justify-content: space-between;
          align-items: center;
          height: var(--page-header-content-height, 42px);
          margin-top: var(--page-header-safe-top, 48px);
          padding: 1px 20px;
        }
        .vnc-btn {
          width: 36px; height: 36px; border: none; background: transparent;
          color: var(--vn-control-color); display: flex; align-items: center;
          justify-content: center; cursor: pointer; transition: transform 95ms ease;
        }
        .vnc-btn:active { transform: scale(0.9); color: var(--vn-ui-text-bright); }
        .vnc-header-center { text-align: center; }
        .vnc-char-name {
          font-size: calc(15px*var(--app-text-scale,1)); font-weight: 500; color: var(--vn-ui-text);
          letter-spacing: 0.12em;
        }
        .vnc-char-sub {
          font-size: max(11px, calc(10px*var(--app-text-scale,1))); color: var(--vn-ui-text-dim);
          letter-spacing: 0.2em; text-transform: uppercase; margin-top: 2px;
        }

        /* ── Scroll ── */
        .vnc-scroll {
          flex: 1; overflow-y: auto; overflow-x: hidden;
          position: relative; z-index: 1; scrollbar-width: none;
        }
        .vnc-scroll::-webkit-scrollbar { display: none; }

        /* ── Canvas ── */
        .vnc-canvas { padding: 16px; display: grid; justify-items: center; }
        .vnc-node {
          display: flex; align-items: center; width: 90%;
          border-radius: var(--ui-radius-card);
          background: var(--vn-sheet); box-shadow: var(--vn-sheet-shadow);
        }
        .vnc-node:nth-of-type(odd) { justify-self: start; }
        .vnc-node:nth-of-type(even) { justify-self: end; }
        .vnc-node[aria-current] { border: 1px solid var(--vn-ui-accent); }
        .vnc-open {
          display: flex; flex: 1; min-width: 0; align-items: center;
          gap: 16px; padding: 16px; cursor: pointer;
        }
        .vnc-svg { width: 36%; height: 36px; fill: none; }
        .vnc-path { stroke-width: 1.5; stroke-dasharray: 4 4; }
        .vnc-path-glow { stroke-width: 5; }
        .vnc-progress {
          display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
          gap: 8px; color: var(--vn-caption); padding: 20px 18px 0;
          font-size: max(11px, calc(12px * var(--app-text-scale, 1))); font-variant-numeric: tabular-nums;
        }
        .vnc-progress b { font-size: calc(21px * var(--app-text-scale, 1)); color: var(--vn-ui-text-bright); }
        .vnc-progress progress { flex: 1 0 100%; height: 6px; accent-color: var(--vn-ui-accent); }
        .vnc-label { display: grid; gap: 4px; text-align: left; overflow-wrap: anywhere; }
        .vnc-label small { color: var(--vn-spot); font-size: max(11px, calc(12px * var(--app-text-scale, 1))); }
        .vnc-star { flex: none; }
        .vnc-header-center { min-width: 0; }
        .vnc-char-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

        .vnc-star {
          width: 16px; height: 16px;
          display: grid;
          place-items: center;
        }
        .vnc-star-core { width: 6px; height: 6px; }

        /* ── Labels ── */
        .vnc-chapter-title {
          font-size: calc(16px*var(--app-text-scale,1)); font-weight: 500;
          color: var(--vn-ui-text-bright); letter-spacing: 0.1em;
        }
        .vnc-chapter-sub {
          font-size: max(11px, calc(11px*var(--app-text-scale,1))); color: var(--vn-ui-text-dim);
          letter-spacing: 0.06em; margin-top: 2px;
        }

        /* ── Action buttons ── */
        .vnc-actions {
          display: flex;
          gap: 6px;
          margin-right: 8px;
        }
        .vnc-action-btn {
          width: 44px; height: 44px; border-radius: 50%;
          border: 1px solid var(--vn-ui-border);
          background: var(--vn-ui-input);
          color: var(--vn-ui-text-dim);
          display: flex; align-items: center; justify-content: center;
          cursor: pointer; transition: transform 95ms ease;
          font-family: inherit;
        }
        .vnc-action-btn:active {
          background: var(--vn-ui-accent-bg);
          color: var(--vn-ui-text);
        }
        .vnc-action-btn[data-loading="true"] {
          opacity: 0.4;
          pointer-events: none;
          animation: vnc-spin 1s linear infinite;
        }
        @keyframes vnc-spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }

        /* ── New chapter ── */
        .vnc-new {
          min-height: 44px;
          display: flex; flex-direction: column; align-items: center; gap: 8px;
          padding: 12px; cursor: pointer; border: none; background: transparent;
          color: var(--vn-ui-text-dim); font-family: inherit; z-index: 2;
          transition: transform 95ms ease;
        }
        .vnc-new:active { color: var(--vn-ui-text); opacity: .7; }
        .vnc-new-dot {
          width: 28px; height: 28px; border-radius: 50%;
          border: 1px dashed var(--vn-ui-border);
          display: flex; align-items: center; justify-content: center;
        }
        .vnc-new-text { font-size: max(11px, calc(11px*var(--app-text-scale,1))); letter-spacing: 0.1em; }

        /* ── Summary badge ── */
        .vnc-summary-badge {
          font-size: max(11px, calc(9px*var(--app-text-scale,1)));
          color: var(--muted);
          letter-spacing: 0.05em;
          margin-top: 2px;
        }
        @media (prefers-reduced-motion: reduce) {
          .vnc-action-btn[data-loading="true"] { animation: none; }
        }
      `}</style>

      {/* ── Top Bar ── */}
      <div className="vnc-topbar">
        <button className="vnc-btn" aria-label="返回選角" onClick={onClose}>
          <ArrowLeft size={20} />
        </button>
        <div className="vnc-header-center">
          <div className="vnc-char-name">{character?.name ?? "角色"}</div>
          <div className="vnc-char-sub">Story Line</div>
        </div>
        <div style={{ width: 40 }} />
      </div>

      <div className="vnc-scroll" ref={scrollRef}>
        <div className="vnc-progress">
          <b>章節星圖</b>
          <span>已歸檔 {archivedCount} / {chapters.length} 章</span>
          {chapters.length > 0 && <progress aria-label="歸檔進度" max={chapters.length} value={archivedCount} />}
        </div>
        <div className="vnc-canvas">
          {chapters.map((ch, i) => (
            <Fragment key={ch.id}>
              <div className="vnc-node" data-archived={ch.archived || undefined}
                aria-current={!ch.archived && i === session.activeChapterIndex ? "step" : undefined}>
                <button type="button" className="vnc-open" onClick={() => onSelect(i)}>
                  <span className="vnc-star">
                    <span className="vnc-star-core" />
                  </span>
                  <span className="vnc-label">
                    <small>第 {i + 1} 章 · {ch.archived ? "已歸檔" : "進行中"}</small>
                    <span className="vnc-chapter-title">{ch.title}</span>
                    {ch.subtitle && <span className="vnc-chapter-sub">{ch.subtitle}</span>}
                    {ch.summaryContent && <span className="vnc-summary-badge">已生成記憶</span>}
                  </span>
                </button>
                {/* Summarize button for archived chapters without summary */}
                {ch.archived && !ch.summaryContent && (
                  <div className="vnc-actions" onClick={(e) => e.stopPropagation()}>
                    <button
                      className="vnc-action-btn"
                      title="生成全域記憶"
                      data-loading={summarizing === i ? "true" : undefined}
                      onClick={() => handleSummarize(i)}
                    >
                      <BookOpen size={12} />
                    </button>
                  </div>
                )}
              </div>
              <svg className="vnc-svg" viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true">
                <path className="vnc-path-glow" d="M50 0v36" />
                <path className="vnc-path" d="M50 0v36" />
              </svg>
            </Fragment>
          ))}
          <button
            className="vnc-new"
            disabled={!canCreateNewChapter}
            onClick={handleNewChapter}
          >
            <div className="vnc-new-dot"><Plus size={14} /></div>
            <span className="vnc-new-text">{canCreateNewChapter ? "新章節" : "請先歸檔目前章節"}</span>
          </button>
        </div>
      </div>

    </div>
  );
}

function numberToChinese(n: number): string {
  const digits = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
  if (n <= 10) return digits[n];
  if (n < 20) return `十${digits[n - 10]}`;
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  return `${digits[tens]}十${ones ? digits[ones] : ""}`;
}
