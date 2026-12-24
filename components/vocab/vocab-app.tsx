// components/vocab/vocab-app.tsx — 背單字：Leitner 間隔複習、錯題本、批次新增。
"use client";

import { useEffect, useMemo, useState } from "react";
import { PageShell } from "@/components/ui/page-shell";
import { loadCharacters } from "@/lib/character-storage";
import { pickDefaultCharacterId } from "@/lib/recent-character";
import { localDateString } from "@/lib/future-letters";
import {
  VOCAB_SESSION_SIZE,
  applyAnswer,
  dueWords,
  loadVocab,
  newWord,
  parseBulk,
  saveVocab,
  sayVocabCheer,
  type VocabWord,
} from "@/lib/vocab";

type Tab = "review" | "words" | "wrong";
type CharLite = { id: string; name: string };
const LIST_PAGE = 80;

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
    commit([...words, newWord(wordIn, meaningIn, exampleIn)]);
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
    commit([...words, ...rows.map(r => newWord(r.word, r.meaning))]);
    setBulkIn("");
    setNotice(`加了 ${rows.length} 個`);
  };

  const removeWord = (id: string) => {
    if (confirmId !== id) {
      setConfirmId(id);
      return;
    }
    setConfirmId(null);
    commit(words.filter(w => w.id !== id));
  };

  const startReview = () => {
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
    if (rest.length === 0 && charId) void sayVocabCheer(charId, next.done, next.forgot).then(setCheer);
  };

  const card = queue && queue.length > 0 ? byId.get(queue[0]) : undefined;
  const finished = queue !== null && queue.length === 0;

  return (
    <PageShell title="背單字" onBack={onClose}>
      <div className="vocab-body">
        <div className="vocab-tabs">
          {([["review", "複習"], ["words", "單字"], ["wrong", "錯題本"]] as const).map(([k, label]) => (
            <button key={k} type="button" className="vocab-tab" aria-pressed={tab === k} onClick={() => { setTab(k); setShown(LIST_PAGE); setNotice(""); }}>
              {label}{k === "review" && dueCount > 0 ? ` ${dueCount}` : ""}
            </button>
          ))}
        </div>

        {tab === "review" && (
          <div className="vocab-card">
            {queue === null && (
              <>
                <p className="vocab-big">{dueCount > 0 ? `今天有 ${dueCount} 個要複習` : words.length === 0 ? "還沒有單字" : "今天都記完了"}</p>
                {words.length === 0 ? (
                  <button type="button" className="vocab-btn vocab-btn-primary" onClick={() => { setTab("words"); setShown(LIST_PAGE); setNotice(""); }}>去加單字</button>
                ) : (<>
                <div className="vocab-field">
                  <span className="vocab-label">誰陪你背</span>
                  {chars.length === 0 ? (
                    <p className="vocab-hint">還沒有角色，也可以直接背</p>
                  ) : (
                    <select className="vocab-input" value={charId} onChange={e => setCharId(e.target.value)}>
                      {chars.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  )}
                </div>
                <button type="button" className="vocab-btn vocab-btn-primary" disabled={dueCount === 0} onClick={startReview}>
                  開始（一次最多 {VOCAB_SESSION_SIZE} 個）
                </button>
                </>)}
              </>
            )}
            {card && (
              <>
                <p className="vocab-hint">還剩 {queue?.length} 個</p>
                {/* 換下一個字時整張換新（key），不會先看到下一個字的意思 */}
                <button key={`${card.id}-${stats.done}`} type="button" className="vocab-flash" data-flipped={flipped ? "true" : undefined} onClick={() => setFlipped(f => !f)} aria-label={flipped ? `${card.word}：${card.meaning}，翻回單字` : `${card.word}，看意思`}>
                  <span className="vocab-flash-inner">
                    <span className="vocab-flash-face">
                      <span className="vocab-flash-word">{card.word}</span>
                      <span className="vocab-hint">點一下看意思</span>
                    </span>
                    <span className="vocab-flash-face is-back">
                      <span className="vocab-flash-word">{card.word}</span>
                      <span className="vocab-flash-meaning">{card.meaning}</span>
                      {card.example && <span className="vocab-hint">{card.example}</span>}
                    </span>
                  </span>
                </button>
                <div className="vocab-actions">
                  <button type="button" className="vocab-btn motion-press" onClick={() => answer(false)}>忘了</button>
                  <button type="button" className="vocab-btn vocab-btn-primary motion-press" onClick={() => answer(true)}>記得</button>
                </div>
              </>
            )}
            {finished && (
              <>
                <p className="vocab-big">這一輪完成</p>
                <p className="vocab-hint">複習 {stats.done} 個，忘了 {stats.forgot} 個</p>
                {cheer && <p className="vocab-cheer">{chars.find(c => c.id === charId)?.name ?? ""}：{cheer}</p>}
                <button type="button" className="vocab-btn" onClick={() => setQueue(null)}>回首頁</button>
              </>
            )}
          </div>
        )}

        {tab === "words" && (
          <>
            <div className="vocab-card">
              <h3 className="vocab-title">新增一個</h3>
              <input className="vocab-input" placeholder="單字" value={wordIn} onChange={e => setWordIn(e.target.value)} />
              <input className="vocab-input" placeholder="意思" value={meaningIn} onChange={e => setMeaningIn(e.target.value)} />
              <input className="vocab-input" placeholder="例句（可不填）" value={exampleIn} onChange={e => setExampleIn(e.target.value)} />
              <button type="button" className="vocab-btn vocab-btn-primary" disabled={!wordIn.trim() || !meaningIn.trim()} onClick={addOne}>加進來</button>
            </div>
            <div className="vocab-card">
              <h3 className="vocab-title">一次貼很多</h3>
              <textarea className="vocab-input vocab-textarea" rows={5} placeholder={"每行一個，例如\napple：蘋果\nbanana - 香蕉"} value={bulkIn} onChange={e => setBulkIn(e.target.value)} />
              <button type="button" className="vocab-btn" disabled={!bulkIn.trim()} onClick={addBulk}>全部加入</button>
            </div>
            {notice && <p className="vocab-hint vocab-notice">{notice}</p>}
            <div className="vocab-card">
              <h3 className="vocab-title">全部 {words.length} 個</h3>
              {words.length === 0 && <p className="vocab-hint">還沒有單字</p>}
              {[...words].reverse().slice(0, shown).map(w => (
                <div key={w.id} className="vocab-item">
                  <div className="vocab-item-main">
                    <span className="vocab-item-word">{w.word}</span>
                    <span className="vocab-hint">{w.meaning}</span>
                  </div>
                  <span className="vocab-hint">第 {w.box} 格</span>
                  <button type="button" className="vocab-del" data-armed={confirmId === w.id ? "1" : "0"} onClick={() => removeWord(w.id)} onBlur={() => setConfirmId(c => (c === w.id ? null : c))}>
                    {confirmId === w.id ? "確定刪？" : "刪除"}
                  </button>
                </div>
              ))}
              {words.length > shown && <button type="button" className="vocab-btn" onClick={() => setShown(s => s + LIST_PAGE)}>再看更多</button>}
            </div>
          </>
        )}

        {tab === "wrong" && (
          <div className="vocab-card">
            <h3 className="vocab-title">錯題本</h3>
            {wrongList.length === 0 && <p className="vocab-hint">沒有忘過的字，很穩</p>}
            {wrongList.slice(0, shown).map(w => (
              <div key={w.id} className="vocab-item">
                <div className="vocab-item-main">
                  <span className="vocab-item-word">{w.word}</span>
                  <span className="vocab-hint">{w.meaning}</span>
                </div>
                <span className="vocab-hint">忘過 {w.wrong} 次</span>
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
