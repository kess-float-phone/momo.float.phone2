"use client";

// components/letters/letter-envelope.tsx
// 桌面信封：角色寄來的信、慢信的回信送到後，回到桌面先跳一封信封，點開讀，看完收好。
// 收好的信在聊天資訊「寫給未來的信」裡隨時能再讀（LetterReader 共用）。

import { useCallback, useEffect, useState } from "react";
import { CharacterSignature } from "@/components/ui/character-signature";
import { loadCharacters } from "@/lib/character-storage";
import { characterHandwritingFamily } from "@/lib/handwriting";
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
import { LetterCloth, LetterScene, motionOff, preloadLetterScene } from "./letter-scene";

function senderName(characterId: string): { name: string; avatar: string | null } {
  const c = loadCharacters().find(x => x.id === characterId);
  return { name: c?.name || "他", avatar: c?.avatar ?? null };
}

/** 火漆章：從底圖那封信上取下來的小花 */
export function LetterSeal({ className = "" }: { className?: string }) {
  return <img className={`letter-seal ${className}`} src="/art/letters/seal.webp" alt="" aria-hidden="true" draggable={false} />;
}

/** 信封打開到信紙攤平的總長，和 styles/letters.css 的 --lt-open 一樣 */
const OPEN_MS = 1150;

/** 一整頁信紙。角色的信讀 title/body；慢信的回信讀 reply，下面附你寄的原信；sent＝你寄出的那封。 */
export function LetterReader({ letter, kind, onClose, closeLabel = "收好", opening = false }: {
  letter: FutureLetter;
  kind: ReadKind;
  onClose: () => void;
  closeLabel?: string;
  /** 第一次拆：先看信封打開、信紙抽出來。點一下就跳過；重讀不用播 */
  opening?: boolean;
}) {
  const [playing, setPlaying] = useState(() => opening && !motionOff());
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => setPlaying(false), OPEN_MS);
    return () => window.clearTimeout(timer);
  }, [playing]);
  const { name } = senderName(letter.characterId);
  const isReply = kind === "reply";
  const isSent = kind === "sent";
  const writtenIso = isReply ? letter.replyAt ?? letter.deliveredAt ?? letter.writtenAt : letter.writtenAt;
  const hand = isSent ? undefined : { fontFamily: characterHandwritingFamily(letter.characterId) };
  return (
    <div
      className="letter-overlay letter-reading"
      data-opening={playing || undefined}
      data-played={opening || undefined}
      onPointerDown={playing ? () => setPlaying(false) : undefined}
      role="dialog"
      aria-modal="true"
      aria-label={isSent ? "你寄出的信" : `${name}的信`}
    >
      {playing && <LetterScene play="open" date={penDate(writtenIso)} />}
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
          <div className="letter-body" data-hand={isSent ? undefined : ""} style={hand}>{isReply ? letter.reply : letter.body}</div>
          <footer className="letter-foot">
            <LetterSeal />
            {isSent
              ? <span className="letter-sign">我</span>
              : <CharacterSignature className="letter-sign" characterId={letter.characterId} name={name} height={52} />}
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

/** 桌面上的信封；一次一封，「等一下再看」只在這次打開 Float 期間不再跳。 */
export function DesktopLetterEnvelope() {
  const [queue, setQueue] = useState<EnvelopeItem[]>([]);
  const [snoozed, setSnoozed] = useState(false);
  const [reading, setReading] = useState<EnvelopeItem | null>(null);
  const refresh = useCallback(() => setQueue(listUnopenedEnvelopes()), []);
  const waiting = queue.length > 0 && !snoozed;
  useEffect(() => { if (waiting) preloadLetterScene(); }, [waiting]);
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
        opening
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
      <div className="letter-envelope">
        <div className="letter-envelope-photo" aria-hidden="true"><span className="letter-pen-date">{penDate(written)}</span></div>
        <div className="letter-envelope-text">
          <span className="letter-envelope-from">
            {avatar && <img src={avatar} alt="" />}
            {isUserLetter(next.letter) ? `${name}回了你的慢信` : `${name}寄來一封信`}
          </span>
          {queue.length > 1 && <span className="letter-envelope-more">還有 {queue.length - 1} 封</span>}
          <div className="letter-envelope-actions">
            <button type="button" className="letter-pill" onClick={() => setReading(next)}>打開</button>
            <button type="button" className="letter-link" onClick={() => setSnoozed(true)}><span>等一下再看</span></button>
          </div>
        </div>
      </div>
    </div>
  );
}

