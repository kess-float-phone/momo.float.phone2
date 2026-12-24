// components/letters/letters-app.tsx — 時光信：他寫給你的信、你寄給他的慢信，寫信寄信都在這裡。
// 資料與聊天資訊頁的「寫給未來的信」同一份（float_future_letters_v1），這裡只是換個集中的入口。
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Bird, MailOpen } from "lucide-react";
import { LetterReader } from "./letter-envelope";
import { PageShell } from "@/components/ui/page-shell";
import { FutureLettersSection } from "@/components/chat/future-letters-section";
import { loadCharacters } from "@/lib/character-storage";
import { pickDefaultCharacterId } from "@/lib/recent-character";
import { FUTURE_LETTERS_UPDATED_EVENT, isUserLetter, loadFutureLetters, markEnvelopeOpened, type FutureLetter } from "@/lib/future-letters";

type CharLite = { id: string; name: string };

function isUnread(letter: FutureLetter) {
  return isUserLetter(letter) ? !!letter.reply && !letter.replyOpened : letter.delivered && !letter.opened;
}

function unreadCount(letters: FutureLetter[], characterId: string): number {
  return letters.filter(l => l.characterId === characterId && isUnread(l)).length;
}

/** 只在獨立信箱顯示未拆信件。尚未寄達的信不在這裡顯示標題或內文。 */
function Mailbox({ letters, unread }: { letters: FutureLetter[]; unread: number }) {
  const [reading, setReading] = useState<FutureLetter | null>(null);
  const first = letters.find(isUnread);
  const pending = letters.filter(letter => !letter.delivered);
  const nextDate = pending.reduce((date, letter) =>
    !date || letter.deliverOn < date ? letter.deliverOn : date, "");
  const kind = reading && isUserLetter(reading) ? "reply" : "letter";

  return (
    <section className="letters-inbox" aria-label="信箱">
      <div className="letters-envelope">
        <span className="letters-stamp" aria-hidden="true">
          <Bird size={30} strokeWidth={1.5} />
          <svg viewBox="0 0 88 48" fill="none" stroke="currentColor" strokeWidth="1.4">
            <circle cx="63" cy="24" r="21" />
            <circle cx="63" cy="24" r="17" />
            <path d="M1 15q10-6 21 0t21 0M1 23q10-6 21 0t21 0M1 31q10-6 21 0t21 0" />
          </svg>
        </span>
        <div className="letters-count">
          <strong>{unread} 封未拆</strong>
          <span>共 {letters.length} 封</span>
        </div>
        {first ? (
          <button type="button" className="letters-open" onClick={() => setReading(first)}>
            <span>{isUserLetter(first) ? "慢信的回信" : first.title || "寄來的信"}</span>
            <b><MailOpen size={17} aria-hidden="true" />{isUserLetter(first) ? "讀回信" : "讀信"}</b>
          </button>
        ) : <p>{letters.length ? "沒有未拆的信" : "還沒有信件"}</p>}
        {nextDate && (
          <div className="letters-postmark">
            <span>{pending.length} 封在途中</span>
            <span>最近寄達日 <time dateTime={nextDate}>{nextDate}</time></span>
          </div>
        )}
      </div>
      {reading && (
        <LetterReader
          letter={reading}
          kind={kind}
          closeLabel="關上"
          onClose={() => {
            markEnvelopeOpened(reading.id, kind);
            setReading(null);
          }}
        />
      )}
    </section>
  );
}

export function LettersApp({ onClose }: { onClose: () => void }) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [chars, setChars] = useState<CharLite[]>([]);
  const [charId, setCharId] = useState("");
  const [letters, setLetters] = useState<FutureLetter[]>([]);

  useEffect(() => {
    const list = loadCharacters().map(c => ({ id: c.id, name: c.name }));
    setChars(list);
    const all = loadFutureLetters();
    // 先開有未拆信的角色，沒有就開最近聊過的
    const withUnread = list.find(c => unreadCount(all, c.id) > 0);
    setCharId(withUnread?.id ?? pickDefaultCharacterId(list));
    const refresh = () => setLetters(loadFutureLetters());
    refresh();
    window.addEventListener(FUTURE_LETTERS_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(FUTURE_LETTERS_UPDATED_EVENT, refresh);
  }, []);

  useEffect(() => {
    const body = bodyRef.current;
    if (!body || !charId) return;
    body.scrollTop = 0;
    body.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [charId]);

  const counts = useMemo(() => new Map(chars.map(c => [c.id, unreadCount(letters, c.id)])), [chars, letters]);

  const mailbox = useMemo(() => letters.filter(l => l.characterId === charId), [letters, charId]);

  return (
    <PageShell title="時光信" onBack={onClose} className="letters-app">
      <div className="letters-body" ref={bodyRef}>
        {chars.length === 0 ? (
          <p className="letters-empty">還沒有角色，先到「角色」建一個</p>
        ) : (
          <>
            <div className="letters-chars" role="tablist" aria-label="和誰的信">
              {chars.map(c => {
                const n = counts.get(c.id) ?? 0;
                return (
                  <button
                    key={c.id}
                    type="button"
                    role="tab"
                    className="letters-char"
                    aria-selected={c.id === charId}
                    onClick={() => setCharId(c.id)}
                  >
                    <span>{c.name}</span>
                    {n > 0 && <span className="letters-char-badge" aria-label={`${n} 封未拆`}>{n}</span>}
                  </button>
                );
              })}
            </div>
            {charId && (
              <div key={charId} className="letters-correspondence">
                <Mailbox letters={mailbox} unread={counts.get(charId) ?? 0} />
                <div className="letters-section chat-info-menu motion-stack">
                  <FutureLettersSection characterId={charId} accent="var(--letter-ink)" />
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </PageShell>
  );
}
