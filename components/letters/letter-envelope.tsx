"use client";

// components/letters/letter-envelope.tsx
// 桌面信封：角色寄來的信、慢信的回信送到後，回到桌面先跳一封信封，點開讀，看完收好。
// 收好的信在聊天資訊「寫給未來的信」裡隨時能再讀（LetterReader 共用）。

import { useCallback, useEffect, useRef, useState } from "react";
import { Mail } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import {
  FUTURE_LETTERS_UPDATED_EVENT,
  formatWrittenDate,
  listUnopenedEnvelopes,
  markEnvelopeOpened,
  type EnvelopeItem,
  type FutureLetter,
} from "@/lib/future-letters";

function senderName(characterId: string): { name: string; avatar: string | null } {
  const c = loadCharacters().find(x => x.id === characterId);
  return { name: c?.name || "他", avatar: c?.avatar ?? null };
}

/** 讀一封信：角色的信讀 title/body；慢信的回信讀 reply，下面附你寄的原信。 */
export function LetterReader({ letter, kind, onClose, closeLabel = "收好" }: {
  letter: FutureLetter;
  kind: "letter" | "reply";
  onClose: () => void;
  closeLabel?: string;
}) {
  const { name } = senderName(letter.characterId);
  const isReply = kind === "reply";
  return (
    <div className="letter-overlay" role="dialog" aria-modal="true" aria-label={`${name}的信`}>
      <div className="letter-paper">
        <div className="letter-head">
          <span className="letter-title">{isReply ? `${name}的回信` : letter.title || `${name}的信`}</span>
          <span className="letter-date">
            {isReply
              ? `${formatWrittenDate(letter.replyAt ?? letter.deliveredAt ?? letter.writtenAt)} 寫的`
              : `${formatWrittenDate(letter.writtenAt)} 寫的・${letter.deliverOn} 寄到`}
          </span>
        </div>
        <div className="letter-body">{isReply ? letter.reply : letter.body}</div>
        {isReply && (
          <details className="letter-original">
            <summary>你寄的信（{formatWrittenDate(letter.writtenAt)}）</summary>
            <div className="letter-body">{letter.body}</div>
          </details>
        )}
        <div className="letter-sign">— {name}</div>
        <button type="button" className="ui-btn ui-btn-primary letter-close" onClick={onClose}>{closeLabel}</button>
      </div>
    </div>
  );
}

/** 封蓋掀開要多久（和 .letter-envelope-flap 的動畫一樣長） */
const OPEN_FLAP_MS = 340;

/** 桌面上的信封；一次一封，「等一下再看」只在這次打開 Float 期間不再跳。 */
export function DesktopLetterEnvelope() {
  const [queue, setQueue] = useState<EnvelopeItem[]>([]);
  const [snoozed, setSnoozed] = useState(false);
  const [reading, setReading] = useState<EnvelopeItem | null>(null);
  const [opening, setOpening] = useState(false);
  const openTimer = useRef<number | null>(null);
  useEffect(() => () => { if (openTimer.current) window.clearTimeout(openTimer.current); }, []);

  // 封蓋先掀開，信紙再出來；系統開了「減少動態效果」就直接看信
  const open = (item: EnvelopeItem) => {
    if (opening) return;
    const show = () => { setOpening(false); setReading(item); };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { show(); return; }
    setOpening(true);
    openTimer.current = window.setTimeout(show, OPEN_FLAP_MS);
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
  return (
    <div className="letter-overlay" role="dialog" aria-modal="true" aria-label="收到一封信">
      <div className="letter-envelope" data-opening={opening ? "true" : undefined}>
        <div className="letter-envelope-sheet" aria-hidden="true" />
        <div className="letter-envelope-flap" aria-hidden="true" />
        <div className="letter-envelope-stamp" aria-hidden="true">
          {avatar ? <img src={avatar} alt="" /> : <Mail size={22} strokeWidth={1.75} />}
        </div>
        <span className="letter-envelope-from">{next.kind === "reply" ? `${name}回了你的慢信` : `${name}寄來一封信`}</span>
        {queue.length > 1 && <span className="letter-envelope-more">還有 {queue.length - 1} 封</span>}
        <div className="letter-envelope-actions">
          <button type="button" className="ui-btn ui-btn-ghost" onClick={() => setSnoozed(true)}>等一下再看</button>
          <button type="button" className="ui-btn ui-btn-primary" onClick={() => open(next)}>打開</button>
        </div>
      </div>
    </div>
  );
}
