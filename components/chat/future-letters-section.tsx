"use client";

// 私聊聊天資訊 → 寫給未來的信。請角色寫信、角色自己挑寄達日，到那天以私聊訊息送到。
import { useEffect, useReducer, useRef, useState, type CSSProperties } from "react";
import { Mail, Send, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/modal";
import { Input, Textarea } from "@/components/ui/form";
import {
  FUTURE_LETTERS_UPDATED_EVENT,
  SLOW_LETTER_DEFAULT_DELAY,
  SLOW_LETTER_DELAYS,
  SLOW_LETTER_MAX_CHARS,
  deleteFutureLetter,
  isLetterReplyStuck,
  isUserLetter,
  loadFutureLetters,
  markEnvelopeOpened,
  markFutureLetterPeeked,
  sendSlowLetter,
  writeFutureLetter,
  writeSlowLetterReply,
  type FutureLetter,
} from "@/lib/future-letters";
import { LetterReader } from "@/components/letters/letter-envelope";
import { isGenerationRunning, runGenerationOnce, subscribeGenerationRuns } from "@/lib/generation-runs";
import { useGenerationFailure, useGenerationRunning } from "@/lib/use-generation-running";
import { giveBackInput, takeRecoveredInput } from "@/lib/generation-journal";

export function FutureLettersSection({ characterId, accent }: {
  characterId: string;
  /** 圖示圓片顏色，與聊天資訊頁其它行保持一致 */
  accent: string;
}) {
  const [letters, setLetters] = useState<FutureLetter[]>([]);
  const [note, setNote] = useState("");
  const runKey = `letter:${characterId}`;
  const writing = useGenerationRunning(runKey);
  const [sealed, setSealed] = useState<{ date: string; cut?: boolean } | null>(null);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const [error, setError] = useState("");
  const [slowBody, setSlowBody] = useState("");
  const [slowDays, setSlowDays] = useState<number>(SLOW_LETTER_DEFAULT_DELAY);
  const [sentDate, setSentDate] = useState<string | null>(null);
  const [slowError, setSlowError] = useState("");
  const [peekTarget, setPeekTarget] = useState<FutureLetter | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FutureLetter | null>(null);
  const [readTarget, setReadTarget] = useState<{ letter: FutureLetter; kind: "letter" | "reply" } | null>(null);

  useEffect(() => {
    const refresh = () => setLetters(loadFutureLetters().filter(l => l.characterId === characterId));
    refresh();
    window.addEventListener(FUTURE_LETTERS_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(FUTURE_LETTERS_UPDATED_EVENT, refresh);
  }, [characterId]);

  // 還沒寄出的字留著：切到別的角色、離開再回來都還在
  const slowKey = `slow-letter:${characterId}`;
  const typed = useRef({ note, slowBody });
  typed.current = { note, slowBody };
  useEffect(() => {
    if (writing) return; // 還在寫：等有結果再說，寫成的那句不用放回來
    const savedNote = takeRecoveredInput(runKey);
    if (savedNote) setNote(current => current || savedNote);
  }, [runKey, writing]);
  useEffect(() => {
    const savedBody = takeRecoveredInput(slowKey);
    if (savedBody) setSlowBody(current => current || savedBody);
    return () => {
      if (typed.current.note.trim()) giveBackInput(runKey, typed.current.note);
      if (typed.current.slowBody.trim()) giveBackInput(slowKey, typed.current.slowBody);
    };
  }, [runKey, slowKey]);
  useGenerationFailure(runKey, setError);
  // 回信寫完、沒寫成時，下面那一列跟著變
  useEffect(() => subscribeGenerationRuns(redraw), []);

  const handleReply = async (id: string) => {
    setSlowError("");
    try {
      await writeSlowLetterReply(id);
    } catch (err) {
      setSlowError(err instanceof Error ? err.message : "這次沒寫成，再試一次");
    }
  };

  const handleWrite = async () => {
    if (isGenerationRunning(runKey)) return;
    setError("");
    setSealed(null);
    try {
      const result = await runGenerationOnce(runKey, async () => {
        const written = await writeFutureLetter(characterId, note);
        if (!written.ok) throw new Error(written.error);
        // 信收好了：離開時收著的那句也不用再放回來
        takeRecoveredInput(runKey);
        return written;
      });
      setNote("");
      setSealed({ date: result.letter.deliverOn, cut: result.cut });
    } catch (err) {
      setError(err instanceof Error ? err.message : "這次沒寫成，晚點再試");
    }
  };

  const handleSend = () => {
    setSlowError("");
    setSentDate(null);
    const result = sendSlowLetter(characterId, slowBody, slowDays);
    if (result.ok) {
      setSlowBody("");
      setSentDate(result.letter.deliverOn);
    } else {
      setSlowError(result.error);
    }
  };

  const sorted = [...letters].sort((a, b) => a.deliverOn.localeCompare(b.deliverOn));

  return (
    <>
      <div className="px-4 pt-3 pb-2 ts-12 font-medium text-[var(--c-text-title)] opacity-80">寫給未來的信</div>
      <div className="menu-group">
        <div className="menu-item">
          <span className="chat-info-icon" style={{ "--icon-color": accent } as CSSProperties}>
            <Mail size={22} strokeWidth={1.75} />
          </span>
          <div className="menu-label-group">
            <span className="menu-label">請他寫一封給未來的信</span>
            <span className="menu-desc">他自己挑日子，到那天才會寄到</span>
          </div>
          <div className="menu-right">
            <button type="button" className="ui-btn ui-btn-primary" disabled={writing} onClick={() => void handleWrite()}>
              {writing ? "寫信中…" : "請他寫"}
            </button>
          </div>
        </div>
        <div className="menu-item">
          <Input
            value={note}
            maxLength={200}
            placeholder="想跟他說的話（選填）"
            disabled={writing}
            onChange={e => setNote(e.target.value)}
          />
        </div>
        {sealed && (
          <div className="menu-item">
            <div className="menu-label-group">
              <span className="menu-label">信封好了，他選了 {sealed.date} 寄到</span>
              {sealed.cut && <span className="menu-desc">模型寫到長度上限，信的結尾可能沒收完</span>}
            </div>
          </div>
        )}
        {error && (
          <div className="menu-item">
            <span className="menu-desc">{error}</span>
          </div>
        )}
        <div className="menu-item">
          <span className="chat-info-icon" style={{ "--icon-color": accent } as CSSProperties}>
            <Send size={22} strokeWidth={1.75} />
          </span>
          <div className="menu-label-group">
            <span className="menu-label">寄一封慢信給他</span>
            <span className="menu-desc">像寄平信：過幾天他才會收到</span>
          </div>
        </div>
        <div className="menu-item">
          <Textarea
            className="future-letters-slow-body"
            value={slowBody}
            maxLength={SLOW_LETTER_MAX_CHARS}
            rows={4}
            placeholder="想慢慢說給他聽的話"
            onChange={e => setSlowBody(e.target.value)}
          />
        </div>
        <div className="menu-item menu-item-stacked">
          <div className="menu-label-group">
            <span className="menu-label">幾天後送到</span>
          </div>
          <div className="menu-right future-letters-slow-delays">
            {SLOW_LETTER_DELAYS.map(d => (
              <button
                key={d}
                type="button"
                className={`ui-btn ${slowDays === d ? "ui-btn-primary" : "ui-btn-ghost"} future-letters-slow-delay`}
                aria-pressed={slowDays === d}
                onClick={() => setSlowDays(d)}
              >
                {d} 天
              </button>
            ))}
            <button type="button" className="ui-btn ui-btn-primary" disabled={!slowBody.trim()} onClick={handleSend}>
              寄出
            </button>
          </div>
        </div>
        {sentDate && (
          <div className="menu-item">
            <div className="menu-label-group">
              <span className="menu-label">信寄出了，{sentDate} 送到</span>
            </div>
          </div>
        )}
        {slowError && (
          <div className="menu-item">
            <span className="menu-desc">{slowError}</span>
          </div>
        )}
        {sorted.map(letter => isUserLetter(letter) ? (
          <div key={letter.id} className="menu-item">
            <div className="menu-label-group">
              <span className="menu-label">你寄的慢信</span>
              <span className="menu-desc">
                {letter.delivered ? `${letter.deliverOn} 已送到${isLetterReplyStuck(letter) ? "，回信沒寫成" : letter.replyPending ? "，等他回信" : letter.reply ? "，他回信了" : ""}` : `${letter.deliverOn} 送到`}
              </span>
            </div>
            <div className="menu-right">
              {isLetterReplyStuck(letter) && (
                <button type="button" className="ui-btn ui-btn-ghost" onClick={() => void handleReply(letter.id)}>請他再回</button>
              )}
              {letter.reply && (
                <button type="button" className="ui-btn ui-btn-ghost" onClick={() => setReadTarget({ letter, kind: "reply" })}>讀回信</button>
              )}
              <button type="button" className="ui-btn ui-btn-ghost" aria-label="刪除這封信" onClick={() => setDeleteTarget(letter)}>
                <Trash2 size={16} />
              </button>
            </div>
          </div>
        ) : (
          <div key={letter.id} className="menu-item">
            <div className="menu-label-group">
              <span className="menu-label">
                {letter.delivered || letter.peeked ? letter.title : `${letter.deliverOn} 寄達`}
              </span>
              <span className="menu-desc">
                {letter.delivered ? `${letter.deliverOn} 已寄到` : letter.peeked ? `${letter.deliverOn} 寄達` : "還封著"}
              </span>
              {!letter.delivered && letter.peeked && (
                <span className="menu-desc" style={{ whiteSpace: "pre-wrap" }}>{letter.body}</span>
              )}
            </div>
            <div className="menu-right">
              {!letter.delivered && !letter.peeked && (
                <button type="button" className="ui-btn ui-btn-ghost" onClick={() => setPeekTarget(letter)}>偷看</button>
              )}
              {letter.delivered && (
                <button type="button" className="ui-btn ui-btn-ghost" onClick={() => setReadTarget({ letter, kind: "letter" })}>讀信</button>
              )}
              <button type="button" className="ui-btn ui-btn-ghost" aria-label="刪除這封信" onClick={() => setDeleteTarget(letter)}>
                <Trash2 size={16} />
              </button>
            </div>
          </div>
        ))}
      </div>
      {readTarget && (
        <LetterReader
          letter={readTarget.letter}
          kind={readTarget.kind}
          closeLabel="關上"
          onClose={() => {
            markEnvelopeOpened(readTarget.letter.id, readTarget.kind);
            setReadTarget(null);
          }}
        />
      )}
      {peekTarget && (
        <ConfirmDialog
          title="要偷看這封信嗎？"
          message="拆開就沒有驚喜了。"
          confirmLabel="偷看"
          onConfirm={() => {
            markFutureLetterPeeked(peekTarget.id);
            setPeekTarget(null);
          }}
          onCancel={() => setPeekTarget(null)}
        />
      )}
      {deleteTarget && (
        <ConfirmDialog
          title="要刪掉這封信嗎？"
          message="刪掉就不會寄出，無法復原。"
          variant="danger"
          confirmLabel="刪除"
          onConfirm={() => {
            deleteFutureLetter(deleteTarget.id);
            setDeleteTarget(null);
          }}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </>
  );
}
