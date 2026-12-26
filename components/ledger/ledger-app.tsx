// components/ledger/ledger-app.tsx — 記帳：收支、月預算、分類合計與角色月底回顧。
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Ellipsis, Trash2, X } from "lucide-react";
import { BagIcon, BowlIcon, BusIcon, CalendarIcon, HouseIcon, MoreIcon, PadIcon, PencilIcon, PlusIcon, WalletIcon } from "@/components/ledger/ledger-icons";
import { LedgerRing, ledgerIntroPending } from "@/components/ledger/ledger-ring";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { OwnCSS, type InkSpot } from "@/components/ui/own-css";
import { PageShell } from "@/components/ui/page-shell";
import { RollingNumber } from "@/components/ui/rolling-number";
import { useOwnPage } from "@/components/ui/use-own-page";
import { SKY_LINE_BELOW, trackSkySides } from "@/lib/home-glass-sides";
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
/** 明細每幾筆包成一組：捲動換色時只重算那一組，不會動到整張清單 */
const LIST_BATCH = 20;

/** 往下滑時一列一列換深字或白字的單位（圓環那一塊永遠在天空上，不用換）。只有已經畫出來的明細會被找到 */
const SKY_ROWS = [
  ".ledger-budget", ".ledger-kinds", ".ledger-amount", ".ledger-cats", ".ledger-cat-btn", ".ledger-extra",
  ".ledger-heading", ".ledger-cat", ".ledger-select", ".ledger-line-btn", ".ledger-panel > .ledger-hint", ".ledger-sums", ".ledger-recap", ".ledger-item",
].join(",");

/** 使用者替這幾塊鋪了底、沒改字色時，要自己選深字或淺字（顏色怎麼用寫在 ledger.css 最後一段） */
const INK_SPOTS: Record<string, InkSpot> = {
  head: { at: [".page-header"] },
  body: { at: [".ledger-body", ".page-body"] },
  card: { at: [".ledger-panel"], paint: "card" },
  pill: { at: [".ledger-submit > span"] },
};

function fmt(n: number): string {
  const cents = Math.round(n * 100) % 100 !== 0;
  return n.toLocaleString("en-US", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: 2 });
}

const categoryIcons = {
  餐飲: BowlIcon, 交通: BusIcon, 購物: BagIcon, 娛樂: PadIcon, 生活: HouseIcon, 其他: MoreIcon,
  [INCOME_CATEGORY]: WalletIcon,
} satisfies Record<(typeof EXPENSE_CATEGORIES)[number] | typeof INCOME_CATEGORY, typeof BowlIcon>;

function CategoryIcon({ name, size = 20 }: { name: string; size?: number }) {
  const Icon = Object.hasOwn(categoryIcons, name) ? categoryIcons[name as keyof typeof categoryIcons] : MoreIcon;
  return <Icon size={size} />;
}

/** 沒用完就不顯示 100%，有花就不顯示 0% */
function percentText(spent: number, budget: number): string {
  const p = spent / budget * 100;
  if (p > 0 && p < 1) return "<1%";
  if (spent > budget) return `${Math.max(101, Math.round(p)).toLocaleString("en-US")}%`;
  return `${spent < budget ? Math.min(99, Math.round(p)) : 100}%`;
}

/** 字越長越小，圓環裡才放得下 */
function sizeOf(text: string): "s" | "m" | "l" {
  return text.length > 11 ? "s" : text.length > 6 ? "m" : "l";
}

// 長金額以可換行的完整數字呈現，避免滾動數字裁切尾數。
function LedgerAmount({ value, className }: { value: string; className?: string }) {
  const [fromZero, setFromZero] = useState(ledgerIntroPending);
  useEffect(() => {
    if (!fromZero) return;
    const raf = requestAnimationFrame(() => setFromZero(false));
    return () => cancelAnimationFrame(raf);
  }, [fromZero]);
  return value.length > 8
    ? <span className={className}>{value}</span>
    : <RollingNumber className={className} value={fromZero ? value.replace(/\d/g, "0") : value} />;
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
  const [loaded, setLoaded] = useState(false);
  // 換月份時月份名往哪邊滑；剛打開是 0，不滑
  const [monthStep, setMonthStep] = useState(0);
  const [editingBudget, setEditingBudget] = useState(false);
  const [menuId, setMenuId] = useState<string | null>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const own = useOwnPage(bodyRef, ".ledger-page", INK_SPOTS);

  // 背景固定，字照位置換色。第一次捲動才開始看；停在最上面時每一行本來就是對的顏色
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    let stop = () => {};
    const start = () => {
      stop = trackSkySides(body, {
        // 地平線離捲動區上緣的距離，跟 ledger.css 的 .ledger-backdrop 同一組數字
        horizon: () => body.clientWidth ? 277.6 - body.clientWidth * .005 + SKY_LINE_BELOW : null,
        rows: scroller => scroller.querySelectorAll(SKY_ROWS),
      });
    };
    // 只在離開、回到最上面那一刻動一次；回到最上面就跟沒滑過一樣，不留字影
    let scrolled = false;
    const onScroll = () => {
      const next = body.scrollTop > 1;
      if (next === scrolled) return;
      scrolled = next;
      body.toggleAttribute("data-scrolled", next);
    };
    body.addEventListener("scroll", start, { once: true, passive: true });
    body.addEventListener("scroll", onScroll, { passive: true });
    return () => { body.removeEventListener("scroll", start); body.removeEventListener("scroll", onScroll); stop(); };
  }, []);

  useEffect(() => {
    const d = loadLedger();
    setData(d);
    setBudgetText(d.budget > 0 ? String(d.budget) : "");
    const list = loadCharacters().map(c => ({ id: c.id, name: c.name }));
    setChars(list);
    setCharId(pickDefaultCharacterId(list));
    setLoaded(true);
  }, []);

  const summary = useMemo(() => summarizeMonth(data.entries, month), [data.entries, month]);
  const left = data.budget - summary.spent;
  const over = data.budget > 0 && left < 0;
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
    if (!Number.isFinite(value) || value <= 0) {
      amountRef.current?.focus();
      return;
    }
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
    setEditingBudget(false);
  };

  const closeBudget = () => {
    setBudgetText(data.budget > 0 ? String(data.budget) : "");
    setEditingBudget(false);
  };

  const goMonth = (delta: number) => {
    setMonth(shiftMonth(month, delta));
    setMonthStep(delta);
    setAddedId("");
    setShown(LIST_PAGE);
    setRecap(null);
    setMenuId(null);
    setConfirmId(null);
  };

  const remove = (id: string) => {
    if (confirmId !== id) {
      setConfirmId(id);
      return;
    }
    setConfirmId(null);
    setMenuId(null);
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

  // 圓環中間：有預算才有百分比；沒預算就放這個月真的數字
  const count = summary.list.length;
  const center = data.budget > 0
    ? { label: over ? "超出預算" : "預算已用", value: percentText(summary.spent, data.budget) }
    : summary.spent > 0
      ? { label: "花出去", value: fmt(summary.spent) }
      : summary.income > 0
        ? { label: "收進來", value: fmt(summary.income) }
        : { label: "這個月", value: "還沒有紀錄" };
  const stats: { label: string; value: string; alert?: boolean }[] = data.budget > 0
    ? [{ label: "花出去", value: fmt(summary.spent) }, { label: over ? "超支" : "還剩", value: fmt(Math.abs(left)), alert: over }]
    : count === 0
      ? []
      : [
          summary.spent > 0 ? { label: "收進來", value: fmt(summary.income) } : { label: "花出去", value: fmt(summary.spent) },
          { label: "紀錄", value: `${count} 筆` },
        ];

  const today = localDateString();
  const shownDate = date || today;
  const dateText = (shownDate.slice(0, 4) === today.slice(0, 4) ? shownDate.slice(5) : shownDate).replaceAll("-", "/");

  return (
    <PageShell title="記帳" onBack={onClose} className="ledger-page">
      <OwnCSS own={own} scope=".ledger-page" />
      <ArtBackdrop src="/art/ledger/sky.webp" darkSrc="/art/ledger/sky-dark.webp" tone="rgb(152 179 222)" className="ledger-backdrop" />
      <div ref={bodyRef} className="ledger-body motion-stack">
        <section className="ledger-hero" aria-label="這個月的收支">
          <div className="ledger-month">
            <button type="button" className="ledger-month-btn" aria-label="上個月" onClick={() => goMonth(-1)}><ChevronLeft size={18.6} strokeWidth={1.2} aria-hidden="true" /></button>
            <h3 key={month} className="ledger-month-name" data-step={monthStep}>{month.slice(0, 4)} 年 {Number(month.slice(5))} 月</h3>
            <button type="button" className="ledger-month-btn" aria-label="下個月" onClick={() => goMonth(1)}><ChevronRight size={18.6} strokeWidth={1.2} aria-hidden="true" /></button>
          </div>
          <LedgerRing
            ready={loaded}
            ratio={data.budget > 0 ? summary.spent / data.budget : 0}
            amount={data.budget > 0 ? summary.spent / data.budget : summary.spent > 0 ? summary.spent : summary.income}
            label={center.label}
            value={center.value}
            format={count === 0 && data.budget <= 0 ? undefined : data.budget > 0 ? x => percentText(x, 1) : x => fmt(Math.round(x))}
            size={center.value === "還沒有紀錄" ? "note" : sizeOf(center.value)}
            over={over}
            progress={data.budget > 0}
          />
          {stats.length > 0 && (
            <div className="ledger-stats" data-long={stats.some(x => x.value.length > 11) ? "1" : "0"}>
              {stats.map(x => (
                <span key={x.label} className="ledger-stat" data-alert={x.alert ? "1" : "0"}>{x.label} <LedgerAmount value={x.value} /></span>
              ))}
            </div>
          )}
        </section>

        <section className="ledger-panel ledger-form" aria-label="記一筆">
          <div className="ledger-budget">
            {editingBudget ? (
              <>
                <label className="ledger-budget-label" htmlFor="ledger-budget">這個月的零用錢</label>
                <span className="ledger-budget-edit">
                  <input id="ledger-budget" autoFocus className="ledger-input" inputMode="decimal" placeholder="設一個數字" value={budgetText} onChange={e => setBudgetText(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !budgetUnchanged) saveBudget(); if (e.key === "Escape") closeBudget(); }} />
                  {/* 數字沒改時顯示「已存」且不能按，免得按了看起來沒反應 */}
                  <button type="button" className="ledger-text-btn" disabled={budgetUnchanged} onClick={saveBudget}>{budgetUnchanged && data.budget > 0 ? "已存" : "存"}</button>
                  <button type="button" className="ledger-icon-btn" aria-label="收起" onClick={closeBudget}><X size={18} strokeWidth={1.2} aria-hidden="true" /></button>
                </span>
              </>
            ) : (
              <button type="button" className="ledger-budget-open" onClick={() => setEditingBudget(true)}>
                <span className="ledger-budget-label">這個月的零用錢</span>
                <span className="ledger-budget-value" data-unset={data.budget > 0 ? "0" : "1"}>{data.budget > 0 ? fmt(data.budget) : "設一個數字"}</span>
                <PencilIcon size={14} />
              </button>
            )}
          </div>
          <div className="ledger-kinds" data-kind={kind}>
            <button type="button" className="ledger-kind" aria-pressed={kind === "expense"} onClick={() => chooseKind("expense")}>花出去</button>
            <button type="button" className="ledger-kind" aria-pressed={kind === "income"} onClick={() => chooseKind("income")}>收進來</button>
          </div>
          <input ref={amountRef} className="ledger-input ledger-amount" aria-label="多少錢" inputMode="decimal" placeholder="多少錢" value={amount} onChange={e => setAmount(e.target.value)} onKeyDown={e => { if (e.key === "Enter") add(); }} />
          <div key={kind} className="ledger-cats" data-single={categories.length === 1 ? "1" : "0"}>
            {categories.map(c => (
              <button key={c} type="button" className="ledger-cat-btn" aria-pressed={category === c} onClick={() => setCategory(c)}><CategoryIcon name={c} size={24.5} /><span>{c}</span></button>
            ))}
          </div>
          <div className="ledger-extra">
            <input className="ledger-input ledger-note" aria-label="備註" maxLength={60} placeholder="備註（可不填）" value={note} onChange={e => setNote(e.target.value)} />
            <label className="ledger-date">
              <CalendarIcon size={15.1} />
              <span aria-hidden="true">{dateText}</span>
              <input type="date" aria-label="日期" value={date} onChange={e => setDate(e.target.value)} onClick={e => { try { e.currentTarget.showPicker(); } catch { /* 不支援就用系統原本的點法 */ } }} />
            </label>
          </div>
        </section>

        {/* 還沒填金額也按得到：會跳去填金額，不會記空的 */}
        <button type="button" className="ledger-submit motion-press" onClick={add}><span><PlusIcon size={13.4} />記一筆</span></button>

        {summary.byCategory.length > 0 && (
          <section className="ledger-panel">
            <h3 className="ledger-heading">錢花去哪了</h3>
            {summary.byCategory.map(c => (
              <div key={c.category} className="ledger-cat">
                <span className="ledger-cat-name"><CategoryIcon name={c.category} size={18} /><span>{c.category}</span></span>
                <span className="ledger-cat-sum">{fmt(c.amount)}</span>
                <div className="ledger-cat-track"><div className="ledger-cat-fill" style={{ transform: `scaleX(${c.amount / maxCat})` }} /></div>
              </div>
            ))}
          </section>
        )}

        <section className="ledger-panel">
          <h3 className="ledger-heading">月底回顧</h3>
          {chars.length === 0 ? (
            <p className="ledger-hint">還沒有角色，先到「角色」建一個</p>
          ) : (
            <select aria-label="月底回顧角色" className="ledger-input ledger-select" value={charId} onChange={e => { setCharId(e.target.value); setRecap(null); }}>
              {chars.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
          <button type="button" className="ledger-line-btn" disabled={!charId || recapBusy || count === 0} onClick={() => void runRecap()}>
            {recapBusy ? "TA 在翻帳本…" : "請 TA 說說這個月"}
          </button>
          {recap && recap.month === month && <p className="ledger-recap" aria-live="polite">{recap.text}</p>}
          <p className="ledger-hint">只會告訴 TA 各分類的合計，不含備註</p>
        </section>

        <section className="ledger-panel">
          <h3 className="ledger-heading">流水<span className="ledger-hint">{count} 筆</span></h3>
          {/* 圖上只有花出去和還剩，收入合計放在這裡 */}
          {count > 0 && <p className="ledger-sums"><span>收進來 {fmt(summary.income)}</span><span>花出去 {fmt(summary.spent)}</span></p>}
          {count === 0 && <p className="ledger-hint">這個月還沒有紀錄</p>}
          {Array.from({ length: Math.ceil(Math.min(count, shown) / LIST_BATCH) }, (_, batch) => (
            <div key={batch} className="ledger-batch">
              {summary.list.slice(batch * LIST_BATCH, Math.min(shown, (batch + 1) * LIST_BATCH)).map(e => (
                <div key={e.id} className={`ledger-item${e.id === addedId ? " motion-added" : ""}`} data-long={fmt(e.amount).length > 10 ? "1" : "0"}>
                  <CategoryIcon name={e.category} />
                  <div className="ledger-item-main">
                    <span className="ledger-item-top">{e.category}{e.note ? <span className="ledger-item-note">·{e.note}</span> : null}</span>
                    <span className="ledger-hint">{e.date.slice(5).replaceAll("-", "/")}</span>
                  </div>
                  <span className="ledger-item-amt" data-type={e.type}>{e.type === "income" ? "+" : "-"}{fmt(e.amount)}</span>
                  <button type="button" className="ledger-icon-btn" aria-expanded={menuId === e.id} aria-label={`${e.category}，更多操作與刪除`} onClick={() => { setMenuId(menuId === e.id ? null : e.id); setConfirmId(null); }}><Ellipsis size={18} strokeWidth={1.2} aria-hidden="true" /></button>
                  {menuId === e.id && (
                    <button type="button" className="ledger-remove" data-armed={confirmId === e.id ? "1" : "0"} onClick={() => remove(e.id)} onBlur={() => setConfirmId(c => (c === e.id ? null : c))}>
                      {confirmId === e.id ? "確定刪？" : <><Trash2 size={16} strokeWidth={1.2} aria-hidden="true" />刪除</>}
                    </button>
                  )}
                </div>
              ))}
            </div>
          ))}
          {count > shown && (
            <button type="button" className="ledger-line-btn" onClick={() => setShown(s => s + LIST_PAGE)}>再看更多</button>
          )}
        </section>
      </div>
    </PageShell>
  );
}
