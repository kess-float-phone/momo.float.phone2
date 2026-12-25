"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus, BookOpen } from "lucide-react";
import { BackIcon } from "./vn-ui";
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
      {/* ── Top Bar ── */}
      <div className="vnc-topbar">
        <button className="vnc-btn" aria-label="返回選角" onClick={onClose}>
          <BackIcon />
        </button>
        <div className="vnc-header-center">
          <div className="vnc-char-name">{character?.name ?? "角色"}</div>
          <div className="vnc-char-sub">Story Line</div>
        </div>
        <span />
      </div>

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
                      aria-label="生成全域記憶"
                      data-loading={summarizing === i ? "true" : undefined}
                      disabled={summaryRunning}
                      onClick={() => handleSummarize(i)}
                    >
                      <BookOpen size={17} strokeWidth={1.2} />
                    </button>
                  </div>
                )}
              </div>
              <svg className="vnc-svg" viewBox="0 0 52 18" preserveAspectRatio="none" aria-hidden="true">
                <path className="vnc-path" d="M26 0v18" />
              </svg>
            </Fragment>
          ))}
          <button
            className="vnc-new"
            disabled={!canCreateNewChapter}
            onClick={handleNewChapter}
          >
            <div className="vnc-new-dot"><Plus size={16} strokeWidth={1.2} /></div>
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
