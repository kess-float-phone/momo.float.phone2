"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Plus, BookOpen, Trash2 } from "lucide-react";
import { BackIcon } from "./vn-ui";
import { VnDeleteDialog } from "./vn-delete-dialog";
import { loadCharacters } from "@/lib/character-storage";
import {
  createOrGetVnSession,
  getVnStorageVersion,
  subscribeVnStorage,
  startNewChapter,
  updateChapterSummary,
  loadVnMessagesForChapter,
  isVnChapterGone,
} from "@/lib/vn-storage";
import { autoVnChapterTitle } from "@/lib/vn-chapter";
import { summarizeVnChapter } from "@/lib/vn-engine";
import { getGenerationNote, isGenerationRunning, runGenerationOnce } from "@/lib/generation-runs";
import { useGenerationFailure, useGenerationRunning } from "@/lib/use-generation-running";
import { explainRequestFailure } from "@/lib/usage-log";
import { ErrorText } from "@/components/ui/error-text";

const chapterText = (messages: { id: string; rawContent: string }[]) => JSON.stringify(messages.map((m) => [m.id, m.rawContent]));

interface VnChaptersProps {
  characterId: string;
  onClose: () => void;
  onSelect: (chapterIndex: number) => void;
  vnTheme?: string;
}

export function VnChapters({ characterId, onClose, onSelect, vnTheme }: VnChaptersProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [, forceUpdate] = useState(0);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  useSyncExternalStore(subscribeVnStorage, getVnStorageVersion, getVnStorageVersion);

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
    // 看存著的現況：連按時畫面還沒重畫
    const current = createOrGetVnSession(characterId).chapters;
    const last = current.at(-1);
    if (last && !last.archived) return;
    const chapter = startNewChapter(session.id, autoVnChapterTitle(current.length));
    forceUpdate((n) => n + 1);
    if (chapter) onSelect(chapter.index);
  }, [characterId, session.id, onSelect]);

  const handleSummarize = useCallback(async (chapterIndex: number) => {
    if (isGenerationRunning(summaryKey)) return;
    setSummaryError("");
    try {
      await runGenerationOnce(summaryKey, async () => {
        const messages = loadVnMessagesForChapter(session.id, chapterIndex);
        if (messages.length === 0) throw new Error("這一章還沒有內容可以整理");
        const before = chapterText(messages);
        let summary: string;
        try {
          summary = await summarizeVnChapter(characterId, messages);
        } catch (err) {
          throw new Error(explainRequestFailure(err));
        }
        // 等的時候原文可能被刪、被改、又多了一則：舊的整理不存，也不自己再送一次
        if (isVnChapterGone(session.id, chapterIndex) || chapterText(loadVnMessagesForChapter(session.id, chapterIndex)) !== before) {
          throw new Error("整理的時候內容變了，沒有存。要的話請再按一次。");
        }
        updateChapterSummary(session.id, chapterIndex, summary);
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
          <div className="vnc-char-sub">故事線</div>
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
                aria-current={!ch.archived && ch.index === session.activeChapterIndex ? "step" : undefined}>
                <button type="button" className="vnc-open" onClick={() => onSelect(ch.index)}>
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
                <div className="vnc-actions">
                  {ch.archived && !ch.summaryContent && (
                    <button
                      className="vnc-action-btn"
                      title="生成全域記憶"
                      aria-label="生成全域記憶"
                      data-loading={summarizing === ch.index ? "true" : undefined}
                      disabled={summaryRunning}
                      onClick={() => handleSummarize(ch.index)}
                    >
                      <BookOpen size={17} strokeWidth={1.2} />
                    </button>
                  )}
                  <button type="button" className="vnc-action-btn" title="刪除這章" aria-label={`刪除第 ${i + 1} 章`} onClick={() => setDeletingId(ch.id)}>
                    <Trash2 size={16} strokeWidth={1.2} />
                  </button>
                </div>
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

      {deletingId && <VnDeleteDialog characterId={characterId} chapterId={deletingId} characterName={character?.name ?? "角色"} onClose={() => setDeletingId(null)} />}
    </div>
  );
}
