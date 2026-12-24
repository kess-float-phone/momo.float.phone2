// components/letters/letters-app.tsx — 時光信：他寫給你的信、你寄給他的慢信，寫信寄信都在這裡。
// 資料與聊天資訊頁的「寫給未來的信」同一份（float_future_letters_v1），這裡只是換個集中的入口。
"use client";

import { useEffect, useMemo, useState } from "react";
import { PageShell } from "@/components/ui/page-shell";
import { FutureLettersSection } from "@/components/chat/future-letters-section";
import { loadCharacters } from "@/lib/character-storage";
import { pickDefaultCharacterId } from "@/lib/recent-character";
import { FUTURE_LETTERS_UPDATED_EVENT, isUserLetter, loadFutureLetters, type FutureLetter } from "@/lib/future-letters";

type CharLite = { id: string; name: string };

/** 這位角色有幾封還沒拆的（他寄到的信、他回的慢信）。 */
function unreadCount(letters: FutureLetter[], characterId: string): number {
  return letters.filter(l => l.characterId === characterId && (
    isUserLetter(l) ? !!l.reply && !l.replyOpened : l.delivered && !l.opened
  )).length;
}

export function LettersApp({ onClose }: { onClose: () => void }) {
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

  const counts = useMemo(() => new Map(chars.map(c => [c.id, unreadCount(letters, c.id)])), [chars, letters]);

  return (
    <PageShell title="時光信" onBack={onClose} className="letters-app">
      <div className="letters-body">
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
                    {c.name}
                    {n > 0 && <span className="letters-char-badge" aria-label={`${n} 封未拆`}>{n}</span>}
                  </button>
                );
              })}
            </div>
            {charId && (
              <div key={charId} className="letters-section chat-info-menu motion-stack">
                <FutureLettersSection characterId={charId} accent="var(--c-icon-active)" />
              </div>
            )}
          </>
        )}
      </div>
    </PageShell>
  );
}
