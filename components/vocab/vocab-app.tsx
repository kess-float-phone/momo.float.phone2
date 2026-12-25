// components/vocab/vocab-app.tsx — 背單字：Leitner 間隔複習、錯題本、批次新增。
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, Check, CirclePlus, FileStack, Layers, Library, Play, RotateCcw, RotateCw, Trash2, UsersRound,
} from "lucide-react";
import { PageShell } from "@/components/ui/page-shell";
import { loadCharacters } from "@/lib/character-storage";
import { pickDefaultCharacterId } from "@/lib/recent-character";
import { localDateString } from "@/lib/future-letters";
import {
  LEITNER_DAYS,
  VOCAB_CAP,
  VOCAB_SESSION_SIZE,
  addWords,
  applyAnswer,
  dueWords,
  loadVocab,
  parseBulk,
  saveVocab,
  sayVocabCheer,
  type VocabWord,
} from "@/lib/vocab";

type Tab = "review" | "words" | "wrong";
type CharLite = { id: string; name: string };
const LIST_PAGE = 80;

function StudyArt({ complete = false }: { complete?: boolean }) {
  return (
    <svg className="vocab-art" viewBox="0 0 200 138" fill="none" aria-hidden="true">
      <circle cx="102" cy="65" r="62" fill="var(--ui-iris)" opacity=".17" />
      <ellipse cx="99" cy="122" rx="72" ry="9" fill="var(--ui-iris)" opacity=".2" />
      <path d="M8 90C-2 47 55 60 59 37S35 16 39 31C44 50 102 61 171 20" stroke="var(--ui-sky)" strokeDasharray="3 4" />
      <g transform="rotate(12 120 64)">
        <rect x="88" y="24" width="74" height="80" rx="8" fill="var(--c-icon-violet)" />
        <rect x="91" y="22" width="70" height="78" rx="7" fill="var(--ui-iris)" />
        <path d="M142 22V54L149 49L156 54V22Z" fill="var(--ui-apricot)" />
      </g>
      <g transform="rotate(-10 86 62)">
        <rect x="49" y="17" width="77" height="84" rx="8" fill="var(--ui-sky)" />
        <rect x="52" y="13" width="74" height="84" rx="7" fill="var(--ui-light)" />
        {complete ? (
          <path d="M74 43l10 10 21-22" stroke="var(--c-icon-blue)" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
        ) : (
          <path d="M89 23Q91 40 108 42Q91 44 89 61Q87 44 70 42Q87 40 89 23" fill="var(--c-icon-blue)" />
        )}
        <path d="M66 67H112M66 76H98" stroke="var(--ui-iris)" strokeWidth="4" strokeLinecap="round" opacity=".6" />
      </g>
      <path d="M19 79L94 97L178 76L166 100L94 122L32 106Z" fill="var(--c-icon-violet)" />
      <path d="M23 73L94 91L176 70L165 96L94 116L33 103Z" fill="var(--ui-light)" />
      <path d="M94 91L176 70L165 96L94 116Z" fill="var(--ui-iris)" opacity=".55" />
      <path d="M94 106Q70 81 15 80L25 66Q69 65 94 91Q124 62 183 63L177 79Q133 78 94 106Z" fill="var(--ui-sky)" />
      <path d="M94 106Q70 81 15 80L25 66Q69 65 94 91Z" fill="var(--ui-light)" opacity=".44" />
      <path d="M35 85L50 88L54 112L46 106L40 110Z" fill="var(--ui-apricot)" />
      <path d="M176 8Q177 20 189 21Q177 22 176 34Q175 22 163 21Q175 20 176 8M22 32l3 7 7 3-7 3-3 7-3-7-7-3 7-3Z" fill="var(--ui-iris)" />
    </svg>
  );
}

function WordBoxes({ words }: { words: VocabWord[] }) {
  const counts = LEITNER_DAYS.map(() => 0);
  for (const word of words) {
    if (word.box >= 1 && word.box <= counts.length) counts[word.box - 1]++;
  }
  const peak = Math.max(...counts, 1);
  return (
    <section className="vocab-card">
      <h3 className="vocab-title"><Layers size={18} aria-hidden="true" />單字分布<span className="vocab-hint">全部 {words.length} 個</span></h3>
      <div className="vocab-boxes">
        {counts.map((count, i) => (
          <div key={i} className="vocab-box">
            <span className="vocab-hint">第 {i + 1} 格</span>
            <strong>{count}</strong>
            <span aria-hidden="true"><i style={{ transform: `scaleY(${count / peak})` }} /></span>
          </div>
        ))}
      </div>
    </section>
  );
}

export function VocabApp({ onClose }: { onClose: () => void }) {
  const [words, setWords] = useState<VocabWord[]>([]);
  const [tab, setTab] = useState<Tab>("review");
  const [chars, setChars] = useState<CharLite[]>([]);
  const [charId, setCharId] = useState("");
  const [queue, setQueue] = useState<string[] | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [stats, setStats] = useState({ done: 0, forgot: 0 });
  const [cheer, setCheer] = useState<string | null>(null);
  const [wordIn, setWordIn] = useState("");
  const [meaningIn, setMeaningIn] = useState("");
  const [exampleIn, setExampleIn] = useState("");
  const [bulkIn, setBulkIn] = useState("");
  const [notice, setNotice] = useState("");
  const [shown, setShown] = useState(LIST_PAGE);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  useEffect(() => {
    setWords(loadVocab());
    const list = loadCharacters().map(c => ({ id: c.id, name: c.name }));
    setChars(list);
    setCharId(pickDefaultCharacterId(list));
  }, []);

  const today = localDateString();
  const dueCount = useMemo(() => dueWords(words, today).length, [words, today]);
  const wrongList = useMemo(
    () => words.filter(w => w.wrong > 0).sort((a, b) => (b.wrongAt ?? "").localeCompare(a.wrongAt ?? "")),
    [words],
  );
  const byId = useMemo(() => new Map(words.map(w => [w.id, w])), [words]);

  const commit = (next: VocabWord[]) => {
    setWords(next);
    saveVocab(next);
  };

  const addOne = () => {
    if (!wordIn.trim() || !meaningIn.trim()) return;
    const added = addWords(words, [{ word: wordIn, meaning: meaningIn, example: exampleIn }]);
    if (added.left.length > 0) {
      setNotice(`最多 ${VOCAB_CAP} 個，先刪掉一些再加`);
      return;
    }
    commit(added.words);
    setWordIn("");
    setMeaningIn("");
    setExampleIn("");
    setNotice("加進來了");
  };

  const addBulk = () => {
    const rows = parseBulk(bulkIn);
    if (rows.length === 0) {
      setNotice("沒有看懂，每行寫「單字：意思」");
      return;
    }
    const added = addWords(words, rows);
    commit(added.words);
    // 放不下的留在輸入框
    setBulkIn(added.left.map(r => `${r.word}：${r.meaning}`).join("\n"));
    setNotice(added.left.length > 0
      ? `最多 ${VOCAB_CAP} 個，加了 ${rows.length - added.left.length} 個，剩 ${added.left.length} 個放不下`
      : `加了 ${rows.length} 個`);
  };

  const removeWord = (id: string) => {
    if (confirmId !== id) {
      setConfirmId(id);
      return;
    }
    setConfirmId(null);
    commit(words.filter(w => w.id !== id));
  };

  // 上一輪的那句晚到時，不要跑到新一輪的結尾
  const roundRef = useRef(0);
  const startReview = () => {
    roundRef.current += 1;
    const ids = dueWords(words, today).slice(0, VOCAB_SESSION_SIZE).map(w => w.id);
    if (ids.length === 0) return;
    setQueue(ids);
    setFlipped(false);
    setStats({ done: 0, forgot: 0 });
    setCheer(null);
  };

  const answer = (remembered: boolean) => {
    if (!queue || queue.length === 0) return;
    const cur = byId.get(queue[0]);
    const rest = queue.slice(1);
    if (cur) commit(words.map(w => (w.id === cur.id ? applyAnswer(w, remembered, today) : w)));
    const next = { done: stats.done + 1, forgot: stats.forgot + (remembered ? 0 : 1) };
    setStats(next);
    setFlipped(false);
    setQueue(rest);
    if (rest.length === 0 && charId) {
      const round = roundRef.current;
      void sayVocabCheer(charId, next.done, next.forgot).then(line => { if (roundRef.current === round) setCheer(line); });
    }
  };

  const card = queue && queue.length > 0 ? byId.get(queue[0]) : undefined;
  const roundSize = stats.done + (queue?.length ?? 0);
  const finished = queue !== null && queue.length === 0;

  return (
    <PageShell title="背單字" onBack={onClose}>
      <div className="vocab-body">
        <div className="vocab-tabs">
          {([["review", "複習"], ["words", "單字"], ["wrong", "錯題本"]] as const).map(([k, label]) => (
            <button key={k} type="button" className="vocab-tab" aria-pressed={tab === k} onClick={() => { setTab(k); setShown(LIST_PAGE); setNotice(""); }}>
              {label}{k === "review" && dueCount > 0 ? ` ${dueCount}` : ""}
              {k === "words" && words.length > 0 && <span> {words.length}</span>}
              {k === "wrong" && wrongList.length > 0 && <span> {wrongList.length}</span>}
            </button>
          ))}
        </div>

        {tab === "review" && (
          <div className="vocab-card vocab-review">
            {queue === null && (
              <>
                <StudyArt complete={words.length > 0 && dueCount === 0} />
                <p className="vocab-big">{dueCount > 0 ? `今天有 ${dueCount} 個要複習` : words.length === 0 ? "還沒有單字" : "今天都記完了"}</p>
                {words.length === 0 ? (
                  <button type="button" className="vocab-btn vocab-btn-primary" onClick={() => { setTab("words"); setShown(LIST_PAGE); setNotice(""); }}>去加單字</button>
                ) : (<>
                <div className="vocab-field">
                  <label className="vocab-label" htmlFor="vocab-companion"><UsersRound size={17} aria-hidden="true" />誰陪你背</label>
                  {chars.length === 0 ? (
                    <p className="vocab-hint">還沒有角色，也可以直接背</p>
                  ) : (
                    <select id="vocab-companion" className="vocab-input" value={charId} onChange={e => setCharId(e.target.value)}>
                      {chars.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  )}
                </div>
                <button type="button" className="vocab-btn vocab-btn-primary" disabled={dueCount === 0} onClick={startReview}>
                  <Play size={17} aria-hidden="true" />開始（一次最多 {VOCAB_SESSION_SIZE} 個）
                </button>
                </>)}
              </>
            )}
            {card && (
              <>
                <div className="vocab-round">
                  <p className="vocab-label">這一輪 · {stats.done} / {roundSize}</p>
                  <p className="vocab-hint" aria-live="polite">還剩 {queue?.length} 個</p>
                  <progress aria-label="本輪已複習" max={roundSize} value={stats.done} />
                </div>
                {/* 換下一個字時整張換新（key），不會先看到下一個字的意思 */}
                <button key={`${card.id}-${stats.done}`} type="button" className="vocab-flash" data-flipped={flipped ? "true" : undefined} onClick={() => setFlipped(f => !f)} aria-label={flipped ? `${card.word}：${card.meaning}，翻回單字` : `${card.word}，看意思`}>
                  <span className="vocab-flash-inner">
                    <span className="vocab-flash-face">
                      <span className="vocab-corner">第 {card.box} 格</span>
                      <span className="vocab-flash-word">{card.word}</span>
                      <span className="vocab-hint"><RotateCw size={16} aria-hidden="true" />點一下看意思</span>
                    </span>
                    <span className="vocab-flash-face is-back">
                      <span className="vocab-corner">第 {card.box} 格</span>
                      <span className="vocab-flash-word">{card.word}</span>
                      <span className="vocab-flash-meaning">{card.meaning}</span>
                      {card.example && <span className="vocab-hint">{card.example}</span>}
                    </span>
                  </span>
                </button>
                <div className="vocab-actions">
                  <button type="button" className="vocab-btn motion-press" onClick={() => answer(false)}><RotateCcw size={18} aria-hidden="true" />忘了</button>
                  <button type="button" className="vocab-btn vocab-btn-primary motion-press" onClick={() => answer(true)}><Check size={18} aria-hidden="true" />記得</button>
                </div>
              </>
            )}
            {finished && (
              <>
                <StudyArt complete />
                <p className="vocab-big">這一輪完成</p>
                <p className="vocab-hint">複習 {stats.done} 個，忘了 {stats.forgot} 個</p>
                {cheer && <p className="vocab-cheer">{chars.find(c => c.id === charId)?.name ?? ""}：{cheer}</p>}
                <button type="button" className="vocab-btn" onClick={() => setQueue(null)}><ArrowLeft size={18} aria-hidden="true" />回首頁</button>
              </>
            )}
          </div>
        )}

        {tab === "review" && (queue === null || finished) && words.length > 0 && <WordBoxes words={words} />}

        {tab === "words" && (
          <>
            <div className="vocab-card">
              <h3 className="vocab-title"><CirclePlus size={18} aria-hidden="true" />新增一個</h3>
              <input className="vocab-input" placeholder="單字" value={wordIn} onChange={e => setWordIn(e.target.value)} />
              <input className="vocab-input" placeholder="意思" value={meaningIn} onChange={e => setMeaningIn(e.target.value)} />
              <input className="vocab-input" placeholder="例句（可不填）" value={exampleIn} onChange={e => setExampleIn(e.target.value)} />
              <button type="button" className="vocab-btn vocab-btn-primary" disabled={!wordIn.trim() || !meaningIn.trim()} onClick={addOne}>加進來</button>
            </div>
            {notice && <p role="status" className="vocab-hint vocab-notice">{notice}</p>}
            <div className="vocab-card">
              <h3 className="vocab-title"><FileStack size={18} aria-hidden="true" />一次貼很多</h3>
              <textarea className="vocab-input vocab-textarea" rows={5} placeholder={"每行一個，例如\napple：蘋果\nbanana - 香蕉"} value={bulkIn} onChange={e => setBulkIn(e.target.value)} />
              <button type="button" className="vocab-btn" disabled={!bulkIn.trim()} onClick={addBulk}>全部加入</button>
            </div>
            <div className="vocab-card">
              <h3 className="vocab-title"><Library size={18} aria-hidden="true" />全部 {words.length} 個</h3>
              {words.length === 0 && <p className="vocab-hint">還沒有單字</p>}
              {[...words].reverse().slice(0, shown).map(w => (
                <div key={w.id} className="vocab-item">
                  <div className="vocab-item-main">
                    <span className="vocab-item-word">{w.word}</span>
                    <span className="vocab-hint">{w.meaning}</span>
                  </div>
                  <span className="vocab-hint vocab-stage">第 {w.box} 格</span>
                  <button type="button" className="vocab-del" data-armed={confirmId === w.id ? "1" : "0"} onClick={() => removeWord(w.id)} onBlur={() => setConfirmId(c => (c === w.id ? null : c))}>
                    {confirmId === w.id ? "確定刪？" : <><Trash2 size={15} aria-hidden="true" />刪除</>}
                  </button>
                </div>
              ))}
              {words.length > shown && <button type="button" className="vocab-btn" onClick={() => setShown(s => s + LIST_PAGE)}>再看更多</button>}
            </div>
          </>
        )}

        {tab === "wrong" && (
          <div className="vocab-card">
            <h3 className="vocab-title"><RotateCcw size={18} aria-hidden="true" />錯題本<span className="vocab-hint">{wrongList.length} 個</span></h3>
            {wrongList.length === 0 && <p className="vocab-hint">沒有忘過的字，很穩</p>}
            {wrongList.slice(0, shown).map(w => (
              <div key={w.id} className="vocab-item">
                <div className="vocab-item-main">
                  <span className="vocab-item-word">{w.word}</span>
                  <span className="vocab-hint">{w.meaning}</span>
                </div>
                <span className="vocab-hint vocab-stage">忘過 {w.wrong} 次</span>
                <button type="button" className="vocab-del" onClick={() => commit(words.map(x => (x.id === w.id ? { ...x, wrong: 0, wrongAt: undefined } : x)))}>
                  移出
                </button>
              </div>
            ))}
            {wrongList.length > shown && <button type="button" className="vocab-btn" onClick={() => setShown(s => s + LIST_PAGE)}>再看更多</button>}
            <p className="vocab-hint">移出只是從錯題本拿掉，單字還在</p>
          </div>
        )}
      </div>
    </PageShell>
  );
}
