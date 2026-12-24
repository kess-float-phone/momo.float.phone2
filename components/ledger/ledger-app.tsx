// components/ledger/ledger-app.tsx — 記帳：收支、月預算、分類合計與角色月底回顧。
"use client";

import { useEffect, useMemo, useState } from "react";
import { PageShell } from "@/components/ui/page-shell";
import { RollingNumber } from "@/components/ui/rolling-number";
import { loadCharacters } from "@/lib/character-storage";
import { pickDefaultCharacterId } from "@/lib/recent-character";
import { localDateString } from "@/lib/future-letters";
import {
  EXPENSE_CATEGORIES,
  INCOME_CATEGORY,
  getLedgerRecap,
  loadLedger,
  monthKey,
  saveLedger,
  shiftMonth,
  summarizeMonth,
  type LedgerData,
} from "@/lib/ledger";

type CharLite = { id: string; name: string };
const LIST_PAGE = 60;

function fmt(n: number): string {
  return Math.round(n * 100) / 100 === Math.round(n) ? String(Math.round(n)) : n.toFixed(2);
}

export function LedgerApp({ onClose }: { onClose: () => void }) {
  const [data, setData] = useState<LedgerData>({ entries: [], budget: 0 });
  const [month, setMonth] = useState(() => monthKey());
  const [kind, setKind] = useState<"expense" | "income">("expense");
  const [category, setCategory] = useState<string>(EXPENSE_CATEGORIES[0]);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(() => localDateString());
  const [budgetText, setBudgetText] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [shown, setShown] = useState(LIST_PAGE);
  const [chars, setChars] = useState<CharLite[]>([]);
  const [charId, setCharId] = useState("");
  const [recap, setRecap] = useState<{ month: string; text: string } | null>(null);
  const [recapBusy, setRecapBusy] = useState(false);
  // 剛記的那一筆：清單裡只有它有進場動作
  const [addedId, setAddedId] = useState("");

  useEffect(() => {
    const d = loadLedger();
    setData(d);
    setBudgetText(d.budget > 0 ? String(d.budget) : "");
    const list = loadCharacters().map(c => ({ id: c.id, name: c.name }));
    setChars(list);
    setCharId(pickDefaultCharacterId(list));
  }, []);

  const summary = useMemo(() => summarizeMonth(data.entries, month), [data.entries, month]);
  const left = data.budget - summary.spent;
  const ratio = data.budget > 0 ? Math.min(1, summary.spent / data.budget) : 0;
  const maxCat = Math.max(1, ...summary.byCategory.map(c => c.amount));

  const commit = (next: LedgerData) => {
    setData(next);
    saveLedger(next);
  };

  const chooseKind = (k: "expense" | "income") => {
    setKind(k);
    setCategory(k === "income" ? INCOME_CATEGORY : EXPENSE_CATEGORIES[0]);
  };

  const add = () => {
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) return;
    const entry = {
      id: `le_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      type: kind,
      amount: Math.round(value * 100) / 100,
      category: kind === "income" ? INCOME_CATEGORY : category,
      note: note.trim().slice(0, 60),
      date: date || localDateString(),
    };
    commit({ ...data, entries: [...data.entries, entry] });
    setAddedId(entry.id);
    setAmount("");
    setNote("");
    setMonth(entry.date.slice(0, 7));
  };

  const budgetUnchanged = (() => { const v = Number(budgetText.trim() || 0); return (Number.isFinite(v) && v > 0 ? v : 0) === data.budget; })();

  const saveBudget = () => {
    const v = Number(budgetText);
    commit({ ...data, budget: Number.isFinite(v) && v > 0 ? v : 0 });
  };

  const remove = (id: string) => {
    if (confirmId !== id) {
      setConfirmId(id);
      return;
    }
    setConfirmId(null);
    commit({ ...data, entries: data.entries.filter(e => e.id !== id) });
  };

  const runRecap = async () => {
    if (!charId || recapBusy) return;
    setRecapBusy(true);
    setRecap(null);
    const r = await getLedgerRecap(month, charId, summary, data.budget);
    setRecap({ month, text: r ? r.text : "這次沒說上話，晚點再試一次。" });
    setRecapBusy(false);
  };

  const categories = kind === "income" ? [INCOME_CATEGORY] : EXPENSE_CATEGORIES;

  return (
    <PageShell title="記帳" onBack={onClose}>
      <div className="ledger-body motion-stack">
        <div className="ledger-card ledger-receipt">
          <div className="ledger-row">
            <button type="button" className="ledger-btn ledger-btn-small" aria-label="上個月" onClick={() => { setMonth(shiftMonth(month, -1)); setShown(LIST_PAGE); setRecap(null); }}>‹</button>
            <h3 className="ledger-title">{month.slice(0, 4)} 年 {Number(month.slice(5))} 月</h3>
            <button type="button" className="ledger-btn ledger-btn-small" aria-label="下個月" onClick={() => { setMonth(shiftMonth(month, 1)); setShown(LIST_PAGE); setRecap(null); }}>›</button>
          </div>
          <div className="ledger-total">
            <span className="ledger-hint">花了</span>
            <RollingNumber className="ledger-total-num" value={fmt(summary.spent)} />
          </div>
          <div className="ledger-row ledger-receipt-line">
            <div className="ledger-stat"><span className="ledger-hint">進帳</span><RollingNumber className="ledger-big" value={fmt(summary.income)} /></div>
            <div className="ledger-stat"><span className="ledger-hint">{data.budget > 0 ? (left >= 0 ? "還剩" : "超支") : "預算"}</span><span className="ledger-big" data-over={data.budget > 0 && left < 0 ? "1" : "0"}><RollingNumber value={data.budget > 0 ? fmt(Math.abs(left)) : "—"} /></span></div>
          </div>
          {data.budget > 0 && (
            <div className="ledger-bar" data-over={left < 0 ? "1" : "0"} role="progressbar" aria-valuenow={Math.round(ratio * 100)} aria-valuemin={0} aria-valuemax={100}>
              <div className="ledger-bar-fill" style={{ transform: `scaleX(${ratio})` }} />
            </div>
          )}
          <div className="ledger-field">
            <span className="ledger-label">這個月的零用錢</span>
            <div className="ledger-row">
              <input className="ledger-input" inputMode="decimal" placeholder="設一個數字" value={budgetText} onChange={e => setBudgetText(e.target.value)} />
              {/* 數字沒改時顯示「已存」且不能按，免得按了看起來沒反應 */}
              <button type="button" className="ledger-btn ledger-btn-small" disabled={budgetUnchanged} onClick={saveBudget}>{budgetUnchanged && data.budget > 0 ? "已存" : "存"}</button>
            </div>
          </div>
        </div>

        <div className="ledger-card">
          <div className="ledger-chips">
            <button type="button" className="ledger-chip" aria-pressed={kind === "expense"} onClick={() => chooseKind("expense")}>花出去</button>
            <button type="button" className="ledger-chip" aria-pressed={kind === "income"} onClick={() => chooseKind("income")}>收進來</button>
          </div>
          <input className="ledger-input" inputMode="decimal" placeholder="多少錢" value={amount} onChange={e => setAmount(e.target.value)} onKeyDown={e => { if (e.key === "Enter") add(); }} />
          <div className="ledger-chips ledger-chips-wrap">
            {categories.map(c => (
              <button key={c} type="button" className="ledger-chip" aria-pressed={category === c} onClick={() => setCategory(c)}>{c}</button>
            ))}
          </div>
          <input className="ledger-input" maxLength={60} placeholder="備註（可不填）" value={note} onChange={e => setNote(e.target.value)} />
          <input className="ledger-input" type="date" value={date} onChange={e => setDate(e.target.value)} />
          <button type="button" className="ledger-btn ledger-btn-primary motion-press" disabled={!(Number(amount) > 0)} onClick={add}>記一筆</button>
        </div>

        {summary.byCategory.length > 0 && (
          <div className="ledger-card">
            <h3 className="ledger-title">錢花去哪了</h3>
            {summary.byCategory.map(c => (
              <div key={c.category} className="ledger-cat">
                <span className="ledger-cat-name">{c.category}</span>
                <div className="ledger-cat-track"><div className="ledger-cat-fill" style={{ transform: `scaleX(${c.amount / maxCat})` }} /></div>
                <span className="ledger-cat-sum">{fmt(c.amount)}</span>
              </div>
            ))}
          </div>
        )}

        <div className="ledger-card">
          <h3 className="ledger-title">月底回顧</h3>
          {chars.length === 0 ? (
            <p className="ledger-hint">還沒有角色，先到「角色」建一個</p>
          ) : (
            <select className="ledger-input" value={charId} onChange={e => { setCharId(e.target.value); setRecap(null); }}>
              {chars.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
          <button type="button" className="ledger-btn" disabled={!charId || recapBusy || summary.list.length === 0} onClick={() => void runRecap()}>
            {recapBusy ? "TA 在翻帳本…" : "請 TA 說說這個月"}
          </button>
          {recap && recap.month === month && <p className="ledger-recap">{recap.text}</p>}
          <p className="ledger-hint">只會告訴 TA 各分類的合計，不含備註</p>
        </div>

        <div className="ledger-card">
          <h3 className="ledger-title">流水</h3>
          {summary.list.length === 0 && <p className="ledger-hint">這個月還沒有紀錄</p>}
          {summary.list.slice(0, shown).map(e => (
            <div key={e.id} className={`ledger-item${e.id === addedId ? " motion-added" : ""}`}>
              <div className="ledger-item-main">
                <span className="ledger-item-top">{e.category}{e.note ? ` · ${e.note}` : ""}</span>
                <span className="ledger-hint">{e.date}</span>
              </div>
              <span className="ledger-item-amt" data-type={e.type}>{e.type === "income" ? "+" : "-"}{fmt(e.amount)}</span>
              <button type="button" className="ledger-del" data-armed={confirmId === e.id ? "1" : "0"} onClick={() => remove(e.id)} onBlur={() => setConfirmId(c => (c === e.id ? null : c))}>
                {confirmId === e.id ? "確定刪？" : "刪除"}
              </button>
            </div>
          ))}
          {summary.list.length > shown && (
            <button type="button" className="ledger-btn" onClick={() => setShown(s => s + LIST_PAGE)}>再看更多</button>
          )}
        </div>
      </div>
    </PageShell>
  );
}
