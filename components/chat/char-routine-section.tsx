"use client";

// 角色作息編輯：睡覺時段、忙碌時段（可選星期），可依人設產生。放在「他的每一天」群組內。
import { useState, type CSSProperties } from "react";
import { Moon } from "lucide-react";
import { Input } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/modal";
import { loadCharacters } from "@/lib/character-storage";
import { generateCharRoutine, loadCharRoutine, saveCharRoutine, type BusyWindow, type CharRoutine, type Regularity } from "@/lib/char-routine";

const DAY_LABELS = ["日", "一", "二", "三", "四", "五", "六"];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const EMPTY: CharRoutine = { sleepStart: "", sleepEnd: "", busy: [], regularity: "normal" };

/** 時間格：兩格平分一行，放得下「01:00 AM」 */
const TIME_FIELD: CSSProperties = { flex: "1 1 118px", width: 118, minWidth: 0, paddingInline: 8 };

const chip = (on: boolean): CSSProperties => ({
  minWidth: 26, padding: "2px 0", borderRadius: 8, fontSize: 12, textAlign: "center", cursor: "pointer",
  border: "1px solid var(--c-input-border)",
  background: on ? "color-mix(in srgb, var(--c-icon-active) 16%, transparent)" : "transparent",
  color: on ? "var(--c-icon-active)" : "var(--c-text-title)",
});

export function CharRoutineSection({ characterId, accent }: { characterId: string; accent: string }) {
  const [routine, setRoutine] = useState<CharRoutine>(() => loadCharRoutine(characterId) ?? EMPTY);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  const commit = (next: CharRoutine) => {
    setRoutine(next);
    saveCharRoutine(characterId, next);
  };
  const setBusyAt = (i: number, patch: Partial<BusyWindow>) =>
    commit({ ...routine, busy: routine.busy.map((b, idx) => (idx === i ? { ...b, ...patch } : b)) });

  const generate = async () => {
    const character = loadCharacters().find(c => c.id === characterId);
    if (!character || busy) return;
    setBusy(true);
    setMsg("");
    try {
      const next = await generateCharRoutine(character);
      commit(next);
      setMsg("已依人設產生，可以再調整");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "產生失敗，請再試一次");
    } finally {
      setBusy(false);
    }
  };

  const summary = routine.sleepStart ? `睡 ${routine.sleepStart}–${routine.sleepEnd}` : routine.busy.length ? `${routine.busy.length} 段忙碌` : "未設定";

  return (
    <>
    <div className="menu-group">
      <div className="menu-item" role="button" tabIndex={0} onClick={() => setOpen(v => !v)} onKeyDown={e => { if (e.key === "Enter") setOpen(v => !v); }}>
        <span className="chat-info-icon" style={{ "--icon-color": accent } as CSSProperties}>
          <Moon size={22} strokeWidth={1.75} />
        </span>
        <div className="menu-label-group">
          <span className="menu-label">他的作息</span>
          <span className="menu-desc">睡覺和忙碌時段；睡覺時訊息會先放著，醒來再回</span>
        </div>
        <div className="menu-right"><span className="ts-12 opacity-60">{summary}</span></div>
      </div>
      {open && (
        <div style={{ padding: "4px 16px 12px", display: "flex", flexDirection: "column", gap: 10, color: "var(--c-text-title)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span className="ts-12">睡覺</span>
            <Input type="time" value={routine.sleepStart} onChange={e => commit({ ...routine, sleepStart: e.target.value })} style={TIME_FIELD} />
            <span className="ts-12">到</span>
            <Input type="time" value={routine.sleepEnd} onChange={e => commit({ ...routine, sleepEnd: e.target.value })} style={TIME_FIELD} />
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span className="ts-12">規律程度</span>
            {([["steady", "很規律"], ["normal", "普通"], ["messy", "很亂"]] as Array<[Regularity, string]>).map(([id, label]) => (
              <button key={id} type="button" style={chip(routine.regularity === id)} onClick={() => commit({ ...routine, regularity: id })}>{label}</button>
            ))}
          </div>
          <div className="ts-12 opacity-55">這是大概的習慣，不是固定時刻表；當天以日程和聊天狀況為準</div>
          {routine.busy.map((b, i) => (
            <div key={i} style={{ display: "flex", flexDirection: "column", gap: 6, paddingTop: 6, borderTop: "1px solid var(--c-input-border)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <Input value={b.label} maxLength={12} placeholder="上班" onChange={e => setBusyAt(i, { label: e.target.value })} style={{ flex: "1 1 100%" }} />
                <Input type="time" value={b.start} onChange={e => setBusyAt(i, { start: e.target.value })} style={TIME_FIELD} />
                <span className="ts-12">到</span>
                <Input type="time" value={b.end} onChange={e => setBusyAt(i, { end: e.target.value })} style={TIME_FIELD} />
                <button type="button" className="ts-12 opacity-60" onClick={() => commit({ ...routine, busy: routine.busy.filter((_, idx) => idx !== i) })}>刪除</button>
              </div>
              <div style={{ display: "flex", gap: 4, alignItems: "center", flexWrap: "wrap" }}>
                {DAY_ORDER.map(d => {
                  const on = b.days.length === 0 || b.days.includes(d);
                  return (
                    <button key={d} type="button" style={chip(on)} onClick={() => {
                      const cur = b.days.length === 0 ? [0, 1, 2, 3, 4, 5, 6] : b.days;
                      const next = cur.includes(d) ? cur.filter(x => x !== d) : [...cur, d].sort();
                      setBusyAt(i, { days: next.length === 7 || next.length === 0 ? [] : next });
                    }}>{DAY_LABELS[d]}</button>
                  );
                })}
                <span className="ts-12 opacity-55">{b.days.length === 0 ? "每天" : ""}</span>
              </div>
            </div>
          ))}
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
            {routine.busy.length < 6 && (
              <button type="button" className="ts-12 font-medium" onClick={() => commit({ ...routine, busy: [...routine.busy, { label: "上班", start: "09:00", end: "18:00", days: [1, 2, 3, 4, 5] }] })}>＋ 加忙碌時段</button>
            )}
            <button type="button" className="ts-12 font-medium" disabled={busy} onClick={() => void generate()}>{busy ? "產生中…" : "依人設產生"}</button>
            {(routine.sleepStart || routine.busy.length > 0) && (
              <button type="button" className="ts-12 opacity-60" onClick={() => setConfirmClear(true)}>清除</button>
            )}
          </div>
          {msg && <div className="ts-12 opacity-65">{msg}</div>}
        </div>
      )}
    </div>
    {confirmClear && (
      <ConfirmDialog
        title="清除他的作息？"
        message="睡覺和忙碌時段會全部清掉，無法復原。"
        variant="danger"
        confirmLabel="清除"
        onConfirm={() => { commit(EMPTY); setMsg(""); setConfirmClear(false); }}
        onCancel={() => setConfirmClear(false)}
      />
    )}
    </>
  );
}
