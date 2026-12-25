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
import { getGenerationNote, isGenerationRunning, runGenerationOnce } from "@/lib/generation-runs";
import { useGenerationFailure, useGenerationRunning } from "@/lib/use-generation-running";
import { explainRequestFailure } from "@/lib/usage-log";
import { ErrorText } from "@/components/ui/error-text";

interface VnChaptersProps {
  characterId: string;
  onClose: () => void;
  onSelect: (chapterIndex: number) => void;
  vnTheme?: string;
}

export function VnChapters({ characterId, onClose, onSelect, vnTheme }: VnChaptersProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [, forceUpdate] = useState(0);

  const character = useMemo(() => {
    return loadCharacters().find((c) => c.id === characterId);
  }, [characterId]);

  // 每次畫都拿最新的：以前記著第一次那份，總結寫好了按鈕還在，再按又算一次
  const session = createOrGetVnSession(characterId);

  const chapters = session.chapters;

  // 總結記在畫面外面：離開再回來還看得到在寫，不會按第二次又算一次
  const summaryKey = `vn-summary:${session.id}`;
  const summaryRunning = useGenerationRunning(summaryKey);
  const summarizing = summaryRunning ? Number(getGenerationNote(summaryKey)) : null;
  const [summaryError, setSummaryError] = useState("");
  useGenerationFailure(summaryKey, setSummaryError);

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
    if (isGenerationRunning(summaryKey)) return;
    setSummaryError("");
    try {
      await runGenerationOnce(summaryKey, async () => {
        const messages = loadVnMessagesForChapter(session.id, chapterIndex);
        if (messages.length === 0) throw new Error("這一章還沒有內容可以整理");
        try {
          updateChapterSummary(session.id, chapterIndex, await summarizeVnChapter(characterId, messages));
        } catch (err) {
          throw new Error(explainRequestFailure(err));
        }
      }, String(chapterIndex));
      forceUpdate((n) => n + 1);
    } catch (err) {
      setSummaryError(err instanceof Error ? err.message : String(err));
    }
  }, [session.id, characterId, summaryKey]);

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

        /* ── Starfield ── */
        .vnc-shell::before {
          content: "";
          position: absolute;
          inset: 0;
          background:
            radial-gradient(1.2px 1.2px at 12% 18%, rgba(255,255,255,0.4), transparent),
            radial-gradient(1px 1px at 28% 42%, rgba(255,255,255,0.25), transparent),
            radial-gradient(0.8px 0.8px at 45% 8%, rgba(255,255,255,0.2), transparent),
            radial-gradient(1px 1px at 62% 55%, rgba(255,255,255,0.3), transparent),
            radial-gradient(0.6px 0.6px at 78% 22%, rgba(255,255,255,0.15), transparent),
            radial-gradient(1.2px 1.2px at 88% 68%, rgba(255,255,255,0.35), transparent),
            radial-gradient(0.8px 0.8px at 8% 75%, rgba(255,255,255,0.2), transparent),
            radial-gradient(1px 1px at 55% 88%, rgba(255,255,255,0.25), transparent),
            radial-gradient(0.6px 0.6px at 35% 65%, rgba(255,255,255,0.15), transparent),
            radial-gradient(1px 1px at 72% 38%, rgba(255,255,255,0.2), transparent),
            radial-gradient(0.8px 0.8px at 18% 92%, rgba(255,255,255,0.15), transparent),
            radial-gradient(1.5px 1.5px at 92% 12%, rgba(255,255,255,0.3), transparent),
            radial-gradient(0.6px 0.6px at 42% 32%, rgba(255,255,255,0.1), transparent),
            radial-gradient(1px 1px at 5% 48%, rgba(255,255,255,0.2), transparent),
            radial-gradient(0.8px 0.8px at 68% 82%, rgba(255,255,255,0.15), transparent);
          pointer-events: none;
          z-index: 0;
          animation: vnc-twinkle 4s ease-in-out infinite alternate;
        }
        @keyframes vnc-twinkle {
          0% { opacity: 0.7; }
          100% { opacity: 1; }
        }

        /* Nebula glow */
        .vnc-shell::after {
          content: "";
          position: absolute;
          inset: 0;
          background:
            radial-gradient(circle at 25% 40%, rgba(100,60,180,0.07) 0%, transparent 50%),
            radial-gradient(circle at 75% 60%, rgba(60,100,200,0.05) 0%, transparent 50%),
            radial-gradient(circle at 50% 80%, rgba(140,80,160,0.04) 0%, transparent 40%);
          pointer-events: none;
          z-index: 0;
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
          justify-content: center; cursor: pointer; transition: all 0.2s;
        }
        .vnc-btn:active { transform: scale(0.9); color: var(--vn-ui-text-bright); }
        .vnc-header-center { text-align: center; }
        .vnc-char-name {
          font-size: calc(15px*var(--app-text-scale,1)); font-weight: 500; color: var(--vn-ui-text);
          letter-spacing: 0.12em;
        }
        .vnc-char-sub {
          font-size: calc(10px*var(--app-text-scale,1)); color: var(--vn-ui-text-dim);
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
          font-size: calc(12px * var(--app-text-scale, 1)); font-variant-numeric: tabular-nums;
        }
        .vnc-progress b { font-size: calc(21px * var(--app-text-scale, 1)); color: var(--vn-ui-text-bright); }
        .vnc-progress progress { flex: 1 0 100%; height: 6px; accent-color: var(--vn-ui-accent); }
        .vnc-label { display: grid; gap: 4px; text-align: left; overflow-wrap: anywhere; }
        .vnc-label small { color: var(--vn-spot); font-size: calc(12px * var(--app-text-scale, 1)); }
        .vnc-star { flex: none; }
        .vnc-header-center { min-width: 0; }
        .vnc-char-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

        /* ── Star graphic ── */
        .vnc-star {
          width: 16px; height: 16px;
          position: relative;
          display: flex; align-items: center; justify-content: center;
        }
        .vnc-star-core {
          width: 6px; height: 6px;
          border-radius: 50%;
          background: #fff;
          box-shadow: 0 0 4px #fff, 0 0 8px rgba(200,180,255,0.6), 0 0 16px rgba(160,140,240,0.3);
          z-index: 3;
        }
        .vnc-star-ring {
          position: absolute;
          inset: -2px;
          border-radius: 50%;
          border: 1px solid var(--vn-ui-border);
          z-index: 2;
        }
        .vnc-star-flare {
          position: absolute;
          inset: -8px;
          border-radius: 50%;
          background: radial-gradient(circle, rgba(180,160,255,0.15) 0%, transparent 70%);
          z-index: 1;
          animation: vnc-flare 3s ease-in-out infinite alternate;
        }
        @keyframes vnc-flare {
          0% { transform: scale(0.8); opacity: 0.5; }
          100% { transform: scale(1.2); opacity: 1; }
        }
        /* Cross rays */
        .vnc-star-ray {
          position: absolute;
          background: linear-gradient(90deg, transparent, var(--vn-ui-accent-dim), transparent);
          z-index: 2;
        }
        .vnc-star-ray-h {
          width: 24px; height: 1px;
          top: 50%; left: 50%;
          transform: translate(-50%, -50%);
        }
        .vnc-star-ray-v {
          width: 1px; height: 24px;
          top: 50%; left: 50%;
          transform: translate(-50%, -50%);
        }

        /* Archived style */
        .vnc-node[data-archived="true"] .vnc-star-core {
          background: rgba(200,180,255,0.5);
          box-shadow: 0 0 4px rgba(200,180,255,0.3);
        }
        .vnc-node[data-archived="true"] .vnc-star-flare { opacity: 0.3; }

        /* ── Labels ── */
        .vnc-chapter-title {
          font-size: calc(16px*var(--app-text-scale,1)); font-weight: 500;
          color: var(--vn-ui-text-bright); letter-spacing: 0.1em;
        }
        .vnc-chapter-sub {
          font-size: calc(11px*var(--app-text-scale,1)); color: var(--vn-ui-text-dim);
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
          cursor: pointer; transition: all 0.2s;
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
          transition: all 0.3s;
        }
        .vnc-new:active { color: var(--vn-ui-text); opacity: .7; }
        .vnc-new-dot {
          width: 28px; height: 28px; border-radius: 50%;
          border: 1px dashed var(--vn-ui-border);
          display: flex; align-items: center; justify-content: center;
        }
        .vnc-new-text { font-size: calc(11px*var(--app-text-scale,1)); letter-spacing: 0.1em; }

        /* ── Summary badge ── */
        .vnc-summary-badge {
          font-size: calc(9px*var(--app-text-scale,1));
          color: rgba(160,140,240,0.6);
          letter-spacing: 0.05em;
          margin-top: 2px;
        }
        @media (prefers-reduced-motion: reduce) {
          .vnc-shell::before, .vnc-star-flare, .vnc-action-btn[data-loading="true"] { animation: none; }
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

      <svg className="vnc-sky" viewBox="0 0 360 340" fill="none" aria-hidden="true">
        <g stroke="currentColor" strokeWidth=".7" opacity=".45">
          <circle cx="214" cy="200" r="126" strokeDasharray="1 5" />
          <circle cx="214" cy="200" r="116" />
          <ellipse cx="214" cy="200" rx="211" ry="61" transform="rotate(-36 214 200)" />
          <path d="m56 166 54 30 38-61 66 65 17-57 57-37 30 70-104 24-34 60 64 18 74-102" />
        </g>
        <g fill="currentColor">
          <circle cx="56" cy="166" r="2" /><circle cx="110" cy="196" r="2" />
          <circle cx="148" cy="135" r="3" /><circle cx="231" cy="143" r="1.5" />
          <circle cx="288" cy="106" r="3" /><circle cx="318" cy="176" r="2" />
          <circle cx="180" cy="260" r="2" /><circle cx="244" cy="278" r="2" />
          <path d="M214 186q1 13 11 14-10 1-11 14-1-13-11-14 10-1 11-14Z" />
        </g>
      </svg>
      {/* ── Scrollable Star Map ── */}
      <div className="vnc-scroll" ref={scrollRef}>
        <div className="vnc-progress">
          <b>章節星圖</b>
          <span>已歸檔 {archivedCount} / {chapters.length} 章</span>
          {summaryError && <span role="alert">這章的記憶沒整理出來：<ErrorText text={summaryError} /></span>}
          {chapters.length > 0 && <progress aria-label="歸檔進度" max={chapters.length} value={archivedCount} />}
        </div>
        <div className="vnc-canvas">
          {chapters.map((ch, i) => (
            <Fragment key={ch.id}>
              <div className="vnc-node" data-archived={ch.archived || undefined}
                aria-current={!ch.archived && i === session.activeChapterIndex ? "step" : undefined}>
                <button type="button" className="vnc-open" onClick={() => onSelect(i)}>
                  <span className="vnc-star">
                    <span className="vnc-star-flare" />
                    <span className="vnc-star-ring" />
                    <span className="vnc-star-ray vnc-star-ray-h" />
                    <span className="vnc-star-ray vnc-star-ray-v" />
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
                      disabled={summaryRunning}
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
