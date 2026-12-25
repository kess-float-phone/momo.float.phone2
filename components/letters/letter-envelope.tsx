"use client";

// components/letters/letter-envelope.tsx
// 桌面信封：角色寄來的信、慢信的回信送到後，回到桌面會飄下一封信，點信封拆開讀，看完收好。
// 收好的信在聊天資訊「寫給未來的信」裡隨時能再讀（LetterReader 共用）。

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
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
import { LetterCloth, NewLetter, motionOff, preloadNewLetter } from "./letter-scene";

function senderName(characterId: string): { name: string } {
  return { name: loadCharacters().find(x => x.id === characterId)?.name || "他" };
}

/** 火漆章：從底圖那封信上取下來的小花 */
export function LetterSeal({ className = "" }: { className?: string }) {
  return <img className={`letter-seal ${className}`} src="/art/letters/seal.webp" alt="" aria-hidden="true" draggable={false} />;
}

/** 點下去到信紙攤平的總長，和 styles/letters.css 的「拆信」一樣；App 裡多 IN_APP_MS 讓信封先出現 */
const OPEN_MS = 2000;
const IN_APP_MS = 300;
/** 滑進時光信圖示的時間 */
const TUCK_MS = 560;
/** 信封斜的角度、信紙抽到底時在畫布上的位置（styles/letters.css 的 .new-letter-sheet 往上走一整張） */
const TILT = -5;
const SHEET = { left: 0.05, top: 0.425, width: 0.9, height: 0.5, rise: 1.02 };

/** 抽出來的信紙和讀信頁那張紙是兩個元素：算出讀信頁的紙要縮到哪裡才會剛好疊在信紙上，換手時看不出來 */
function unfoldFrom(overlay: HTMLElement): CSSProperties | null {
  const letter = overlay.querySelector<HTMLElement>(".new-letter");
  const paper = overlay.querySelector<HTMLElement>(".letter-paper");
  if (!letter || !paper || !letter.offsetWidth || !paper.offsetWidth) return null;
  const w = letter.offsetWidth, h = letter.offsetHeight;
  const rad = (TILT * Math.PI) / 180;
  // 信紙上緣中點，相對於信封轉動的中心（50%、70%）
  const dx = (SHEET.left + SHEET.width / 2 - 0.5) * w;
  const dy = (SHEET.top - SHEET.height * SHEET.rise - 0.7) * h;
  const x = letter.offsetLeft + w / 2 + dx * Math.cos(rad) - dy * Math.sin(rad);
  const y = letter.offsetTop + h * 0.7 + dx * Math.sin(rad) + dy * Math.cos(rad);
  return {
    "--from-x": `${x - (paper.offsetLeft + paper.offsetWidth / 2)}px`,
    "--from-y": `${y - paper.offsetTop}px`,
    "--from-w": (SHEET.width * w) / paper.offsetWidth,
    "--from-h": (SHEET.height * h) / paper.offsetHeight,
  } as CSSProperties;
}

/** 收進圖示：時光信（或裝著它的資料夾）就在眼前時飛過去，不在這一頁就往下收 */
function tuckTo(overlay: HTMLElement): CSSProperties {
  const letter = overlay.querySelector<HTMLElement>(".new-letter");
  const box = overlay.getBoundingClientRect();
  const icon = [...document.querySelectorAll<HTMLElement>("[data-letters-icon] .icon-glyph-box")]
    .map(el => el.getBoundingClientRect())
    .find(r => r.width > 0 && r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top && r.bottom <= box.bottom);
  if (!letter || !icon) return { "--to-x": "0px", "--to-y": `${box.height * 0.6}px`, "--to-s": 0.3 } as CSSProperties;
  return {
    "--to-x": `${icon.left + icon.width / 2 - box.left - (letter.offsetLeft + letter.offsetWidth / 2)}px`,
    "--to-y": `${icon.top + icon.height / 2 - box.top - (letter.offsetTop + letter.offsetHeight * 0.7)}px`,
    "--to-s": (icon.width * 0.72) / letter.offsetWidth,
  } as CSSProperties;
}

/** 桌面：信先飄下來等人點。拆信從同一個信封接著播，中間不換畫面 */
interface Arrival {
  caption: string;
  more: number;
  onLater: () => void;
}

/** 一整頁信紙。角色的信讀 title/body；慢信的回信讀 reply，下面附你寄的原信；sent＝你寄出的那封。 */
export function LetterReader({ letter, kind, onClose, closeLabel = "收好", opening = false, arrival }: {
  letter: FutureLetter;
  kind: ReadKind;
  onClose: () => void;
  closeLabel?: string;
  /** 第一次拆：信封打開、信紙抽出來攤平。再點一下就直接看信；重讀不用播 */
  opening?: boolean;
  arrival?: Arrival;
}) {
  const overlay = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<"wait" | "tuck" | "open" | "read">(() => arrival ? "wait" : opening && !motionOff() ? "open" : "read");
  const [path, setPath] = useState<CSSProperties>();
  const later = useRef(arrival?.onLater);
  later.current = arrival?.onLater;
  const total = OPEN_MS + (arrival ? 0 : IN_APP_MS);
  useLayoutEffect(() => {
    if (phase === "open" && overlay.current) setPath(unfoldFrom(overlay.current) ?? undefined);
  }, [phase]);
  useEffect(() => {
    if (phase !== "open" && phase !== "tuck") return;
    const timer = window.setTimeout(() => { if (phase === "open") setPhase("read"); else later.current?.(); }, phase === "open" ? total : TUCK_MS);
    return () => window.clearTimeout(timer);
  }, [phase, total]);
  const open = () => setPhase(motionOff() ? "read" : "open");
  const putAway = () => {
    if (motionOff() || !overlay.current) return later.current?.();
    setPath(tuckTo(overlay.current));
    setPhase("tuck");
  };
  const playing = phase === "open";
  const showsPaper = playing || phase === "read";
  const { name } = senderName(letter.characterId);
  const isReply = kind === "reply";
  const isSent = kind === "sent";
  const writtenIso = isReply ? letter.replyAt ?? letter.deliveredAt ?? letter.writtenAt : letter.writtenAt;
  const hand = isSent ? undefined : { fontFamily: characterHandwritingFamily(letter.characterId) };
  return (
    <div
      ref={overlay}
      className="letter-overlay letter-reading"
      data-phase={phase}
      data-from={arrival ? "desktop" : undefined}
      data-played={opening || arrival ? "" : undefined}
      style={path}
      onPointerDown={playing ? () => setPhase("read") : undefined}
      role="dialog"
      aria-modal="true"
      aria-label={!showsPaper ? "收到一封信" : isSent ? "你寄出的信" : `${name}的信`}
    >
      {phase !== "read" && arrival && <><i className="new-letter-veil" /><i className="new-letter-hush" /></>}
      {showsPaper && <LetterCloth />}
      {phase !== "read" && <NewLetter date={penDate(writtenIso)} />}
      {arrival && !showsPaper && (
        <>
          <button type="button" className="new-letter-hit" aria-label="拆開信" disabled={phase === "tuck"} onClick={open} />
          <div className="new-letter-text">
            <p>{arrival.caption}</p>
            <button type="button" disabled={phase === "tuck"} onClick={putAway}>等一下再看</button>
            {arrival.more > 0 && <span>還有 {arrival.more} 封</span>}
          </div>
        </>
      )}
      {showsPaper && <div className="letter-scroll">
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
      </div>}
    </div>
  );
}

/** 還沒拆的信有幾封：時光信圖示上的數字 */
export function useUnopenedLetters(): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const refresh = () => setCount(listUnopenedEnvelopes().length);
    refresh();
    window.addEventListener(FUTURE_LETTERS_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(FUTURE_LETTERS_UPDATED_EVENT, refresh);
  }, []);
  return count;
}

/** 桌面上的信；一次一封，「等一下再看」只在這次打開 Float 期間不再跳。 */
export function DesktopLetterEnvelope() {
  const [queue, setQueue] = useState<EnvelopeItem[]>([]);
  const [snoozed, setSnoozed] = useState(false);
  const [ready, setReady] = useState(false);
  const refresh = useCallback(() => setQueue(listUnopenedEnvelopes()), []);
  const waiting = queue.length > 0 && !snoozed;
  // 圖都解好才開始飄，不會先飄下半個信封
  useEffect(() => {
    if (!waiting) return;
    let alive = true;
    void preloadNewLetter().then(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, [waiting]);
  useEffect(() => {
    refresh();
    window.addEventListener(FUTURE_LETTERS_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(FUTURE_LETTERS_UPDATED_EVENT, refresh);
  }, [refresh]);

  const next = queue[0];
  if (!next || snoozed || !ready) return null;
  const { name } = senderName(next.letter.characterId);
  return (
    <LetterReader
      key={`${next.kind}-${next.letter.id}`}
      letter={next.letter}
      kind={next.kind}
      closeLabel="收進時光信"
      arrival={{
        caption: isUserLetter(next.letter) ? `${name}回了你的慢信` : `${name}寄來一封信`,
        more: queue.length - 1,
        onLater: () => setSnoozed(true),
      }}
      onClose={() => markEnvelopeOpened(next.letter.id, next.kind)}
    />
  );
}
