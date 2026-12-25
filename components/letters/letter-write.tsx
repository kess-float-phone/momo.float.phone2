// components/letters/letter-write.tsx — 寫一封信：我寫慢信給他，或請他寫一封給未來的我。
// 寄信、請他寫信的流程和聊天資訊頁「寫給未來的信」相同（同一份資料、同一個生成鍵）。
"use client";

import { useEffect, useRef, useState } from "react";
import {
  SLOW_LETTER_DEFAULT_DELAY, SLOW_LETTER_DELAYS, SLOW_LETTER_MAX_CHARS,
  localDateString, sendSlowLetter, writeFutureLetter,
} from "@/lib/future-letters";
import { isGenerationRunning, runGenerationOnce } from "@/lib/generation-runs";
import { useGenerationFailure, useGenerationRunning } from "@/lib/use-generation-running";
import { giveBackInput, takeRecoveredInput } from "@/lib/generation-journal";

/** 封好的那封：誰寫的、哪天到 */
export type SealedLetter = { mode: "mine" | "his"; characterId: string; date: string; cut?: boolean };

export function LetterWrite({ characterId, name, initialMode = "mine", onSealed }: {
  characterId: string;
  name: string;
  initialMode?: SealedLetter["mode"];
  onSealed: (sealed: SealedLetter) => void;
}) {
  const [mode, setMode] = useState(initialMode);
  const [note, setNote] = useState("");
  const [body, setBody] = useState("");
  const [days, setDays] = useState<number>(SLOW_LETTER_DEFAULT_DELAY);
  const [sendError, setSendError] = useState("");
  const [error, setError] = useState("");
  const runKey = `letter:${characterId}`;
  const slowKey = `slow-letter:${characterId}`;
  const writing = useGenerationRunning(runKey);

  // 他寫信要等一陣子：寫好時人已經離開這頁，就不要把畫面拉走
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);

  // 還沒寄出的字留著：切到別的角色、離開再回來都還在
  const typed = useRef({ note, body });
  typed.current = { note, body };
  useEffect(() => {
    if (writing) return; // 還在寫：等有結果再說，寫成的那句不用放回來
    const saved = takeRecoveredInput(runKey);
    if (saved) setNote(current => current || saved);
  }, [runKey, writing]);
  useEffect(() => {
    const saved = takeRecoveredInput(slowKey);
    if (saved) setBody(current => current || saved);
    return () => {
      if (typed.current.note.trim()) giveBackInput(runKey, typed.current.note);
      if (typed.current.body.trim()) giveBackInput(slowKey, typed.current.body);
    };
  }, [runKey, slowKey]);
  useGenerationFailure(runKey, setError);

  const askHim = async () => {
    if (isGenerationRunning(runKey)) return;
    setError("");
    try {
      const result = await runGenerationOnce(runKey, async () => {
        const written = await writeFutureLetter(characterId, note);
        if (!written.ok) throw new Error(written.error);
        // 信收好了：離開時收著的那句也不用再放回來
        takeRecoveredInput(runKey);
        return written;
      });
      setNote("");
      typed.current.note = "";
      if (here.current) onSealed({ mode: "his", characterId, date: result.letter.deliverOn, cut: result.cut });
    } catch (err) {
      setError(err instanceof Error ? err.message : "這次沒寫成，晚點再試");
    }
  };

  const send = () => {
    setSendError("");
    const result = sendSlowLetter(characterId, body, days);
    if (result.ok) {
      setBody("");
      typed.current.body = "";
      onSealed({ mode: "mine", characterId, date: result.letter.deliverOn });
    } else {
      setSendError(result.error);
    }
  };

  const today = localDateString();

  return (
    <div className="letters-write">
      <div className="letters-tabs" role="tablist" aria-label="誰來寫">
        <button type="button" role="tab" aria-selected={mode === "mine"} onClick={() => setMode("mine")}><span>我寫給他</span></button>
        <button type="button" role="tab" aria-selected={mode === "his"} onClick={() => setMode("his")}><span>請他寫給我</span></button>
      </div>

      {mode === "mine" ? (
        <>
          <div className="letter-sheet">
            <time className="letter-pen-date" dateTime={today}>{today.replace(/-/g, ".")}</time>
            <p className="letter-title">給{name}</p>
            <textarea
              className="letters-paper-input"
              aria-label="信的內容"
              value={body}
              maxLength={SLOW_LETTER_MAX_CHARS}
              placeholder="想慢慢說給他聽的話"
              onChange={e => setBody(e.target.value)}
            />
          </div>
          <div className="letters-days" role="radiogroup" aria-label="幾天後送到">
            <span>幾天後送到</span>
            {SLOW_LETTER_DELAYS.map(d => (
              <button key={d} type="button" role="radio" aria-checked={days === d} onClick={() => setDays(d)}><span>{d} 天</span></button>
            ))}
          </div>
          {sendError && <p className="letters-error" role="alert">{sendError}</p>}
          <button type="button" className="letter-pill" disabled={!body.trim()} onClick={send}>寄出</button>
        </>
      ) : (
        <>
          <div className="letter-sheet letters-ask">
            <p className="letter-title">請{name}寫一封給未來的信</p>
            <p className="letters-hint">他自己挑日子，到那天才會寄到</p>
            <textarea
              className="letters-paper-input"
              aria-label="想跟他說的話"
              value={note}
              maxLength={200}
              disabled={writing}
              placeholder="想跟他說的話（選填）"
              onChange={e => setNote(e.target.value)}
            />
          </div>
          {error && <p className="letters-error" role="alert">{error}</p>}
          <button type="button" className="letter-pill" disabled={writing} onClick={() => void askHim()}>{writing ? "寫信中…" : "請他寫"}</button>
        </>
      )}
    </div>
  );
}
