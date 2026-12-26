// components/letters/letters-app.tsx — 時光信：他寫給你的信、你寄給他的慢信，寫信寄信都在這裡。
// 資料與聊天資訊頁的「寫給未來的信」同一份（float_future_letters_v1），這裡只是換個集中的入口。
"use client";

import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { LetterReader, LetterSeal } from "./letter-envelope";
import { EnvelopeDate, EnvelopeFrame, EnvelopePhoto, LetterCloth, LetterScene, preloadLetterScene } from "./letter-scene";
import { LetterWrite, type SealedLetter } from "./letter-write";
import { isOpened, isSealed, isUnread, isWaiting, letterTitle, penDate, zhDate, type ReadKind } from "./letter-labels";
import { ConfirmDialog } from "@/components/ui/modal";
import { PageShell } from "@/components/ui/page-shell";
import { loadCharacters } from "@/lib/character-storage";
import { pickDefaultCharacterId } from "@/lib/recent-character";
import { subscribeGenerationRuns } from "@/lib/generation-runs";
import {
  FUTURE_LETTERS_UPDATED_EVENT, deleteFutureLetter, isLetterReplyStuck, isUserLetter, loadFutureLetters,
  markEnvelopeOpened, markFutureLetterPeeked, writeSlowLetterReply, type FutureLetter,
} from "@/lib/future-letters";

type CharLite = { id: string; name: string };
type Tab = "waiting" | "opened" | "sent";
type View = { kind: "home" } | { kind: "box"; tab: Tab } | { kind: "write"; mode?: SealedLetter["mode"] } | { kind: "sealed"; sealed: SealedLetter };

const TABS: { id: Tab; label: string; empty: string }[] = [
  { id: "waiting", label: "待開啟", empty: "沒有等著拆的信" },
  { id: "opened", label: "已拆封", empty: "還沒有拆過的信" },
  { id: "sent", label: "已寄出", empty: "還沒有寄出過信" },
];

const IN_TAB: Record<Tab, (l: FutureLetter) => boolean> = { waiting: isWaiting, opened: isOpened, sent: isUserLetter };

const byDate = (a: FutureLetter, b: FutureLetter) => a.deliverOn.localeCompare(b.deliverOn);

/** 首頁放哪一封：寄到還沒拆的 → 最快寄到的 → 你寄在路上的 → 最近看過的 */
function pickFeatured(letters: FutureLetter[]): FutureLetter | undefined {
  const sorted = [...letters].sort(byDate);
  return sorted.find(isUnread) ?? sorted.find(isSealed) ?? sorted.find(l => !l.delivered) ?? sorted[sorted.length - 1];
}

export function LettersApp({ onClose }: { onClose: () => void }) {
  const [chars, setChars] = useState<CharLite[]>([]);
  const [ready, setReady] = useState(false);
  const [all, setAll] = useState<FutureLetter[]>([]);
  const [view, setView] = useState<View>({ kind: "home" });
  const [filter, setFilter] = useState("");
  const [writeTo, setWriteTo] = useState("");
  const [reading, setReading] = useState<{ letter: FutureLetter; kind: ReadKind; opening: boolean } | null>(null);
  const [peekTarget, setPeekTarget] = useState<FutureLetter | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FutureLetter | null>(null);
  const [error, setError] = useState("");
  const [, redraw] = useReducer((count: number) => count + 1, 0);

  useEffect(() => {
    const list = loadCharacters().map(c => ({ id: c.id, name: c.name }));
    setChars(list);
    // 先寫給有未拆信的角色，沒有就選最近聊過的
    const stored = loadFutureLetters();
    setWriteTo(list.find(c => stored.some(l => l.characterId === c.id && isUnread(l)))?.id ?? pickDefaultCharacterId(list));
    const refresh = () => setAll(loadFutureLetters());
    refresh();
    setReady(true);
    preloadLetterScene();
    window.addEventListener(FUTURE_LETTERS_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(FUTURE_LETTERS_UPDATED_EVENT, refresh);
  }, []);
  // 回信寫完、沒寫成時，「請他再回」跟著變
  useEffect(() => subscribeGenerationRuns(redraw), []);

  const names = useMemo(() => new Map(chars.map(c => [c.id, c.name])), [chars]);
  const letters = useMemo(() => all.filter(l => names.has(l.characterId)), [all, names]);
  const nameOf = (l: FutureLetter) => names.get(l.characterId) ?? "他";

  const read = (letter: FutureLetter, kind: ReadKind, opening = false) => setReading({ letter, kind, opening });
  const askReply = async (id: string) => {
    setError("");
    try {
      await writeSlowLetterReply(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "這次沒寫成，再試一次");
    }
  };

  /** 這封信現在能做的事（首頁和清單共用） */
  const actionOf = (l: FutureLetter): { label: string; run: () => void } => {
    if (isUserLetter(l)) {
      if (l.reply) return { label: isUnread(l) ? "拆開回信" : "讀回信", run: () => read(l, "reply", isUnread(l)) };
      return { label: "看寄出的信", run: () => read(l, "sent") };
    }
    if (l.delivered) return { label: isUnread(l) ? "拆開信" : "再讀一次", run: () => read(l, "letter", isUnread(l)) };
    return l.peeked ? { label: "再看一眼", run: () => read(l, "letter") } : { label: "偷看一眼", run: () => setPeekTarget(l) };
  };

  const whenOf = (l: FutureLetter): string => {
    const date = zhDate(l.deliverOn);
    if (!isUserLetter(l)) return isUnread(l) ? `${date}寄到，可以拆了` : l.delivered ? `${date}寄到` : `${date}可拆信`;
    if (!l.delivered) return `${date}送到`;
    if (l.reply) return isUnread(l) ? "他回信了，可以拆了" : "他回信了";
    return `${date}已送到${isLetterReplyStuck(l) ? "，回信沒寫成" : l.replyPending ? "，等他回信" : ""}`;
  };

  const dialogs = (
    <>
      {reading && (
        <LetterReader
          letter={reading.letter}
          kind={reading.kind}
          opening={reading.opening}
          closeLabel="收好"
          onClose={() => {
            // 偷看的信還沒寄到，寄到那天照樣會再跳信封
            if (reading.kind !== "sent" && reading.letter.delivered) markEnvelopeOpened(reading.letter.id, reading.kind);
            setReading(null);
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
            read({ ...peekTarget, peeked: true }, "letter", true);
            setPeekTarget(null);
          }}
          onCancel={() => setPeekTarget(null)}
        />
      )}
      {deleteTarget && (
        <ConfirmDialog
          title="要刪掉這封信嗎？"
          message={deleteTarget.delivered ? "刪掉就不能再看，無法復原。" : "刪掉就不會寄出，無法復原。"}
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

  const goWrite = (characterId?: string) => {
    if (characterId) setWriteTo(characterId);
    setView({ kind: "write" });
  };

  if (view.kind === "write") {
    return (
      <PageShell title="寫一封信" onBack={() => setView({ kind: "home" })} className="letters-app">
        <LetterCloth />
        <div className="letters-page">
          {chars.length > 1 && <CharTabs chars={chars} value={writeTo} onChange={setWriteTo} label="和誰的信" />}
          {writeTo && (
            <LetterWrite
              key={writeTo}
              characterId={writeTo}
              name={names.get(writeTo) ?? "他"}
              initialMode={view.mode}
              onSealed={sealed => setView({ kind: "sealed", sealed })}
            />
          )}
        </div>
      </PageShell>
    );
  }

  if (view.kind === "sealed") {
    const { mode, characterId, date, cut } = view.sealed;
    const who = names.get(characterId) ?? "他";
    return (
      <PageShell title="寫一封信" onBack={() => setView({ kind: "home" })} className="letters-app letters-home">
        <LetterCloth />
        <LetterScene play="seal" date={penDate(new Date().toISOString())} />
        <div className="letters-front">
          <section className="letters-now" data-after="seal" role="status">
            <p className="letters-from">{mode === "mine" ? <>我<i />寄給{who}</> : <>{who}<i />寄給我</>}</p>
            <h2>{mode === "mine" ? "信寄出了" : "信封好了"}</h2>
            <p className="letters-when">{mode === "mine" ? `${zhDate(date)}送到` : `他選了 ${zhDate(date)}寄到`}</p>
            {cut && <p className="letters-when">模型寫到長度上限，信的結尾可能沒收完</p>}
            <div className="letters-actions">
              <button type="button" className="letter-pill" onClick={() => { setFilter(""); setView({ kind: "box", tab: mode === "mine" ? "sent" : "waiting" }); }}>回到信箱</button>
              <button type="button" className="letter-link" onClick={() => { setWriteTo(characterId); setView({ kind: "write", mode }); }}><span>再寫一封</span></button>
            </div>
          </section>
        </div>
      </PageShell>
    );
  }

  if (view.kind === "box") {
    const tab = view.tab;
    const pool = filter ? letters.filter(l => l.characterId === filter) : letters;
    const rows = pool.filter(IN_TAB[tab]).sort((a, b) =>
      tab === "waiting" ? Number(isUnread(b)) - Number(isUnread(a)) || byDate(a, b) : b.writtenAt.localeCompare(a.writtenAt));
    const unreadOf = (id: string) => letters.filter(l => l.characterId === id && isUnread(l)).length;
    return (
      <PageShell title="信箱" onBack={() => setView({ kind: "home" })} className="letters-app">
        <LetterCloth />
        <div className="letters-page">
          <div className="letters-tabs" role="tablist" aria-label="信箱分類">
            {TABS.map(t => {
              const n = pool.filter(IN_TAB[t.id]).length;
              return (
                <button key={t.id} type="button" role="tab" aria-selected={t.id === tab} onClick={() => setView({ kind: "box", tab: t.id })}>
                  <span>{t.label}{n > 0 ? ` ${n}` : ""}</span>
                </button>
              );
            })}
          </div>
          {chars.length > 1 && (
            <CharTabs chars={[{ id: "", name: "全部" }, ...chars]} value={filter} onChange={setFilter} label="和誰的信" badge={unreadOf} />
          )}
          <LetterCounts letters={pool} />
          {error && <p className="letters-error" role="alert">{error}</p>}
          {rows.length === 0 ? (
            <div className="letters-none">
              <LetterSeal />
              <p>{TABS.find(t => t.id === tab)?.empty}</p>
              {chars.length > 0 && <button type="button" className="letter-link" onClick={() => goWrite(filter)}><span>寫一封信</span></button>}
            </div>
          ) : (
            <ul className="letters-list" key={`${tab}-${filter}`}>
              {rows.map(l => {
                const mine = isUserLetter(l);
                const asReply = mine && tab !== "sent";
                const act = tab === "sent" && !l.reply ? { label: "再看", run: () => read(l, "sent") } : actionOf(l);
                const stuck = isLetterReplyStuck(l);
                return (
                  <li key={l.id}>
                    <button type="button" className="letters-row" data-unread={isUnread(l) || undefined} onClick={act.run}>
                      <span className="letters-row-who">
                        {asReply ? `${nameOf(l)}　回信給我` : mine ? `我　寄給${nameOf(l)}` : `${nameOf(l)}　寄給我`}
                        <time dateTime={(asReply ? l.replyAt : undefined) ?? l.writtenAt}>{penDate((asReply ? l.replyAt : undefined) ?? l.writtenAt)}</time>
                      </span>
                      <strong>{asReply ? `${nameOf(l)}的回信` : letterTitle(l, nameOf(l))}</strong>
                      {tab === "sent" && <span className="letters-row-text">{l.body}</span>}
                      <span className="letters-row-when">{whenOf(l)}<b>{act.label}</b></span>
                    </button>
                    {!asReply && (
                      <button type="button" className="letters-trash" aria-label="刪除這封信" onClick={() => setDeleteTarget(l)}>
                        <Trash2 size={17} strokeWidth={1.2} />
                      </button>
                    )}
                    {tab === "sent" && (stuck || l.reply) && (
                      <div className="letters-more">
                        {stuck
                          ? <button type="button" className="letter-link" onClick={() => void askReply(l.id)}><span>請他再回</span></button>
                          : <button type="button" className="letter-link" onClick={() => read(l, "sent")}><span>看我寄的信</span></button>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {dialogs}
      </PageShell>
    );
  }

  const featured = pickFeatured(letters);
  const unread = !!featured && isUnread(featured);
  const mine = !!featured && isUserLetter(featured);
  const reply = mine && !!featured?.reply;
  const act = featured && actionOf(featured);
  const write = (
    <button type="button" className={unread ? "letter-link" : "letter-pill"} disabled={!writeTo} onClick={() => goWrite(featured?.characterId)}>
      <span>寫一封信</span>
    </button>
  );
  const sentAt = featured && penDate((reply ? featured.replyAt : undefined) ?? featured.writtenAt);

  return (
    <PageShell
      title="時光信"
      onBack={onClose}
      className="letters-app letters-home"
      rightAction={<button type="button" className="letters-box-btn" onClick={() => setView({ kind: "box", tab: "waiting" })}>信箱</button>}
    >
      <EnvelopePhoto />
      <EnvelopeFrame><EnvelopeDate date={sentAt} /></EnvelopeFrame>
      {ready && (
        <div className="letters-front">
          {featured && act ? (
            <section className="letters-now" key={featured.id}>
              <p className="letters-from">
                {reply ? <>{nameOf(featured)}<i />回信給我</> : mine ? <>我<i />寄給{nameOf(featured)}</> : <>{nameOf(featured)}<i />寄給我</>}
              </p>
              <h2>{reply ? `${nameOf(featured)}的回信` : letterTitle(featured, nameOf(featured))}</h2>
              <p className="letters-when">{whenOf(featured)}</p>
              <div className="letters-actions">
                {unread && <button type="button" className="letter-pill" onClick={act.run}>{act.label}</button>}
                {write}
                {!unread && <button type="button" className="letter-link" onClick={act.run}><span>{act.label}</span></button>}
              </div>
            </section>
          ) : (
            <section className="letters-now">
              <h2>{chars.length ? "還沒有信" : "還沒有角色"}</h2>
              <p className="letters-when">{chars.length ? "寄給他，或請他寫一封給未來的你" : "先到「角色」建一個，才有人能通信"}</p>
              <div className="letters-actions">{write}</div>
            </section>
          )}
          <LetterCounts letters={letters} />
          <nav className="letters-foot" aria-label="信箱分類">
            {TABS.map(t => {
              const n = t.id === "waiting" ? letters.filter(isWaiting).length : 0;
              return <button key={t.id} type="button" onClick={() => setView({ kind: "box", tab: t.id })}>{t.label}{n > 0 ? ` ${n}` : ""}</button>;
            })}
          </nav>
        </div>
      )}
      {dialogs}
    </PageShell>
  );
}

/** 幾封未拆、幾封在途中、最近哪天寄達、一共幾封 */
function LetterCounts({ letters }: { letters: FutureLetter[] }) {
  if (!letters.length) return null;
  const onWay = letters.filter(l => !l.delivered);
  const next = onWay.reduce((date, l) => (!date || l.deliverOn < date ? l.deliverOn : date), "");
  return (
    <p className="letters-count">
      <span>{letters.filter(isUnread).length} 封未拆</span>
      {next && <span>{onWay.length} 封在途中</span>}
      {next && <span>最近 <time dateTime={next}>{zhDate(next)}</time>寄達</span>}
      <span>共 {letters.length} 封</span>
    </p>
  );
}

function CharTabs({ chars, value, onChange, label, badge }: {
  chars: CharLite[];
  value: string;
  onChange: (id: string) => void;
  label: string;
  badge?: (id: string) => number;
}) {
  // 只在換人時把那一格捲進來；每次重畫都捲，整頁會被拉回最上面
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    row.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [value]);
  return (
    <div ref={row} className="letters-chars" role="tablist" aria-label={label}>
      {chars.map(c => {
        const n = c.id && badge ? badge(c.id) : 0;
        return (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={c.id === value}
            onClick={() => onChange(c.id)}
          >
            <span>{c.name}</span>
            {n > 0 && <em aria-label={`${n} 封未拆`}>{n}</em>}
          </button>
        );
      })}
    </div>
  );
}
