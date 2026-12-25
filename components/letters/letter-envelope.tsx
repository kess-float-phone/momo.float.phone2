"use client";

// components/letters/letter-envelope.tsx
// 桌面信封：角色寄來的信、慢信的回信送到後，回到桌面先跳一封信封，點開讀，看完收好。
// 收好的信在聊天資訊「寫給未來的信」裡隨時能再讀（LetterReader 共用）。

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { loadCharacters } from "@/lib/character-storage";
import {
  FUTURE_LETTERS_UPDATED_EVENT,
  formatWrittenDate,
  isUserLetter,
  listUnopenedEnvelopes,
  markEnvelopeOpened,
  type EnvelopeItem,
  type FutureLetter,
} from "@/lib/future-letters";
import { penDate, zhDate, type ReadKind } from "./letter-labels";

/** 內頁和讀信頁的布面，裁自首頁底圖 */
export function LetterCloth() {
  return <ArtBackdrop src="/art/letters/cloth.webp" tone="var(--lt-cloth)" />;
}

function senderName(characterId: string): { name: string; avatar: string | null } {
  const c = loadCharacters().find(x => x.id === characterId);
  return { name: c?.name || "他", avatar: c?.avatar ?? null };
}

/** 火漆章：從底圖那封信上取下來的小花 */
export function LetterSeal({ className = "" }: { className?: string }) {
  return <img className={`letter-seal ${className}`} src="/art/letters/seal.webp" alt="" aria-hidden="true" draggable={false} />;
}

/** 一整頁信紙。角色的信讀 title/body；慢信的回信讀 reply，下面附你寄的原信；sent＝你寄出的那封。 */
export function LetterReader({ letter, kind, onClose, closeLabel = "收好" }: {
  letter: FutureLetter;
  kind: ReadKind;
  onClose: () => void;
  closeLabel?: string;
}) {
  const { name } = senderName(letter.characterId);
  const isReply = kind === "reply";
  const isSent = kind === "sent";
  const writtenIso = isReply ? letter.replyAt ?? letter.deliveredAt ?? letter.writtenAt : letter.writtenAt;
  return (
    <div className="letter-overlay letter-reading" role="dialog" aria-modal="true" aria-label={isSent ? "你寄出的信" : `${name}的信`}>
      <LetterCloth />
      <div className="letter-scroll">
        <article className="letter-paper">
          <time className="letter-pen-date" dateTime={formatWrittenDate(writtenIso)}>{penDate(writtenIso)}</time>
          <header className="letter-head">
            <h2 className="letter-title">{isReply ? `${name}的回信` : isSent ? `給${name}` : letter.title || `${name}的信`}</h2>
            {!isReply && (
              <span className="letter-date">
                {zhDate(letter.deliverOn)}{letter.delivered ? "寄到" : isSent ? "送到" : "才寄到，你先偷看了"}
              </span>
            )}
          </header>
          <div className="letter-body">{isReply ? letter.reply : letter.body}</div>
          <footer className="letter-foot">
            <LetterSeal />
            <span className="letter-sign">{isSent ? "我" : name}</span>
          </footer>
          {isReply && (
            <details className="letter-original">
              <summary>你寄的信（{zhDate(formatWrittenDate(letter.writtenAt))}）</summary>
              <div className="letter-body">{letter.body}</div>
            </details>
          )}
        </article>
        <button type="button" className="letter-pill letter-close" onClick={onClose}>{closeLabel}</button>
      </div>
    </div>
  );
}

/** 信封滑開要多久（和 .letter-envelope-photo 的動畫一樣長） */
const OPEN_MS = 340;

/** 桌面上的信封；一次一封，「等一下再看」只在這次打開 Float 期間不再跳。 */
export function DesktopLetterEnvelope() {
  const [queue, setQueue] = useState<EnvelopeItem[]>([]);
  const [snoozed, setSnoozed] = useState(false);
  const [reading, setReading] = useState<EnvelopeItem | null>(null);
  const [opening, setOpening] = useState(false);
  const openTimer = useRef<number | null>(null);
  useEffect(() => () => { if (openTimer.current) window.clearTimeout(openTimer.current); }, []);

  // 信紙先從信封裡抽出來，再攤成一頁；關掉動效就直接看信
  const open = (item: EnvelopeItem) => {
    if (opening) return;
    const show = () => { setOpening(false); setReading(item); };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || document.querySelector('[data-ui-motion="off"]')) { show(); return; }
    setOpening(true);
    openTimer.current = window.setTimeout(show, OPEN_MS);
  };

  const refresh = useCallback(() => setQueue(listUnopenedEnvelopes()), []);
  useEffect(() => {
    refresh();
    window.addEventListener(FUTURE_LETTERS_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(FUTURE_LETTERS_UPDATED_EVENT, refresh);
  }, [refresh]);

  if (reading) {
    return (
      <LetterReader
        letter={reading.letter}
        kind={reading.kind}
        closeLabel="收進時光信"
        onClose={() => {
          markEnvelopeOpened(reading.letter.id, reading.kind);
          setReading(null);
        }}
      />
    );
  }
  const next = queue[0];
  if (!next || snoozed) return null;
  const { name, avatar } = senderName(next.letter.characterId);
  const written = next.kind === "reply" ? next.letter.replyAt ?? next.letter.writtenAt : next.letter.writtenAt;
  return (
    <div className="letter-overlay" role="dialog" aria-modal="true" aria-label="收到一封信">
      <div className="letter-envelope" data-opening={opening ? "true" : undefined}>
        <div className="letter-envelope-sheet" aria-hidden="true" />
        <div className="letter-envelope-photo" aria-hidden="true"><span className="letter-pen-date">{penDate(written)}</span></div>
        <div className="letter-envelope-text">
          <span className="letter-envelope-from">
            {avatar && <img src={avatar} alt="" />}
            {isUserLetter(next.letter) ? `${name}回了你的慢信` : `${name}寄來一封信`}
          </span>
          {queue.length > 1 && <span className="letter-envelope-more">還有 {queue.length - 1} 封</span>}
          <div className="letter-envelope-actions">
            <button type="button" className="letter-pill" onClick={() => open(next)}>打開</button>
            <button type="button" className="letter-link" onClick={() => setSnoozed(true)}><span>等一下再看</span></button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 信封上透出來的淡淡筆跡：看不出內容，只有裝飾 */
const scribble = (x: number, y: number, length: number, slope: number, seed: number) => {
  let d = `M${x} ${y}`;
  for (let i = 0, px = x; px < x + length; i++) {
    const step = 5 + ((i * 7 + seed) % 5);
    const tall = (i * 5 + seed) % 6 === 0 ? 11 : 4 + ((i + seed) % 3);
    const gap = (i * 3 + seed) % 11 === 0;
    const yy = (at: number) => (y + (at - x) * slope).toFixed(1);
    if (gap) { px += step + 5; d += `M${px} ${yy(px)}`; continue; }
    d += `q${(step * 0.7).toFixed(1)} ${-tall} ${(step * 0.3).toFixed(1)} ${(step * slope).toFixed(1)}t${(step * 0.7).toFixed(1)} 0`;
    px += step;
  }
  return d;
};
const SCRIBBLES = [
  scribble(84, 398, 235, 0.13, 1), scribble(80, 428, 200, 0.13, 4), scribble(176, 462, 60, 0.13, 2),
  scribble(262, 592, 112, 0.2, 3), scribble(196, 612, 168, 0.2, 5),
].join("");

/** 疊在底圖上的東西：跟著底圖一起縮放，位置才會一直貼在信封上 */
export function EnvelopeInk({ date }: { date?: string }) {
  return (
    <div className="letters-ink" style={{ "--ink-ratio": 1290 / 2795 } as CSSProperties}>
      <div className="letters-ink-frame">
        {date && <svg viewBox="0 0 600 1300" aria-hidden="true"><path d={SCRIBBLES} /></svg>}
        {date && <span className="letter-pen-date" aria-label={`寄信日 ${date}`}>{date}</span>}
      </div>
    </div>
  );
}
