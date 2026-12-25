"use client";

// 聊天資訊 →「他的每一天」→ 他的目標：長期、中期、短期，可依人設補齊、手動加改、標記做到了。
// 日程每天會排 0～2 項相關的事；做到的移到「做到過的事」，之後聊天他會記得。
import { useEffect, useState, type CSSProperties } from "react";
import { Check, Target, X } from "lucide-react";
import { Input } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/modal";
import {
  addCharGoal,
  CHAR_GOALS_EVENT,
  completeCharGoal,
  GOAL_TERM_LABEL,
  GOAL_TERMS,
  goalsSummary,
  loadCharGoals,
  removeAchievement,
  removeCharGoal,
  suggestCharGoals,
  updateCharGoal,
  type CharGoals,
  type GoalTerm,
} from "@/lib/char-goals";

const TERM_HINT: Record<GoalTerm, string> = { long: "一兩年以上", mid: "幾個月", short: "這幾週" };

function fmtDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function CharGoalsSection({ characterId, accent }: { characterId: string; accent: string }) {
  const [data, setData] = useState<CharGoals>(() => loadCharGoals(characterId));
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState<Record<GoalTerm, string>>({ long: "", mid: "", short: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [removing, setRemoving] = useState<{ id: string; text: string; achieved: boolean } | null>(null);

  useEffect(() => {
    const refresh = () => setData(loadCharGoals(characterId));
    refresh();
    window.addEventListener(CHAR_GOALS_EVENT, refresh);
    return () => window.removeEventListener(CHAR_GOALS_EVENT, refresh);
  }, [characterId]);

  const add = (term: GoalTerm) => {
    if (addCharGoal(characterId, term, drafts[term])) setDrafts(d => ({ ...d, [term]: "" }));
    else if (drafts[term].trim()) setMsg(`${GOAL_TERM_LABEL[term]}目標已經夠多了，先完成或刪掉一個`);
  };

  const suggest = async () => {
    if (busy) return;
    setBusy(true);
    setMsg("");
    const n = await suggestCharGoals(characterId);
    setBusy(false);
    setMsg(n > 0 ? "已依人設補上，可以再改" : n === 0 ? "每一期都有目標了" : "產生失敗，請確認輔助 API 後再試");
  };

  const summary = goalsSummary(characterId) || "未設定";
  const emptyTerms = GOAL_TERMS.some(t => !data.goals.some(g => g.term === t));

  return (
    <>
    <div className="menu-group char-goals">
      <div className="menu-item" role="button" tabIndex={0} aria-expanded={open} onClick={() => setOpen(v => !v)} onKeyDown={e => { if (e.key === "Enter") setOpen(v => !v); }}>
        <span className="chat-info-icon" style={{ "--icon-color": accent } as CSSProperties}>
          <Target size={22} strokeWidth={1.75} />
        </span>
        <div className="menu-label-group">
          <span className="menu-label">他的目標</span>
          <span className="menu-desc">他自己在努力的事；日程會排相關的事，做到了他會記得</span>
        </div>
        <div className="menu-right"><span className="ts-12 opacity-60">{summary}</span></div>
      </div>
      {open && (
        <div className="char-goals-body">
          {GOAL_TERMS.map(term => {
            const list = data.goals.filter(g => g.term === term);
            return (
              <div key={term} className="char-goals-term">
                <div className="char-goals-term-title">{GOAL_TERM_LABEL[term]}<span>{TERM_HINT[term]}</span></div>
                {list.map(g => (
                  <div key={g.id} className="char-goals-row">
                    <Input
                      defaultValue={g.text}
                      maxLength={60}
                      aria-label={`${GOAL_TERM_LABEL[term]}目標`}
                      onBlur={e => { if (e.target.value.trim() && e.target.value !== g.text) updateCharGoal(characterId, g.id, e.target.value); }}
                    />
                    <button type="button" className="char-goals-icon-btn char-goals-done" aria-label="做到了" onClick={() => completeCharGoal(characterId, g.id)}>
                      <Check size={18} />
                    </button>
                    <button type="button" className="char-goals-icon-btn" aria-label="刪除" onClick={() => setRemoving({ id: g.id, text: g.text, achieved: false })}>
                      <X size={18} />
                    </button>
                  </div>
                ))}
                <div className="char-goals-row">
                  <Input
                    value={drafts[term]}
                    maxLength={60}
                    placeholder={`加一個${GOAL_TERM_LABEL[term]}目標`}
                    onChange={e => setDrafts(d => ({ ...d, [term]: e.target.value }))}
                    onKeyDown={e => { if (e.key === "Enter") add(term); }}
                  />
                  <button type="button" className="ui-btn ui-btn-soft-action char-goals-add" disabled={!drafts[term].trim()} onClick={() => add(term)}>加入</button>
                </div>
              </div>
            );
          })}
          {emptyTerms && (
            <button type="button" className="ui-btn ui-btn-outline char-goals-suggest" disabled={busy} onClick={() => void suggest()}>
              {busy ? "產生中…" : "依人設補上空的目標"}
            </button>
          )}
          {msg && <div className="ts-12 opacity-65">{msg}</div>}
          {data.achieved.length > 0 && (
            <div className="char-goals-term">
              <div className="char-goals-term-title">做到過的事</div>
              {data.achieved.map(a => (
                <div key={a.id} className="char-goals-row char-goals-achieved">
                  <span className="char-goals-achieved-text">{a.text}</span>
                  <span className="ts-12 opacity-55">{GOAL_TERM_LABEL[a.term]}・{fmtDate(a.doneAt)}</span>
                  <button type="button" className="char-goals-icon-btn" aria-label="刪除" onClick={() => setRemoving({ id: a.id, text: a.text, achieved: true })}>
                    <X size={18} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
    {removing && (
      <ConfirmDialog
        title={removing.achieved ? "刪除這件做到過的事？" : "刪除這個目標？"}
        message={`「${removing.text}」刪除後無法復原。`}
        variant="danger"
        confirmLabel="刪除"
        onConfirm={() => {
          if (removing.achieved) removeAchievement(characterId, removing.id);
          else removeCharGoal(characterId, removing.id);
          setRemoving(null);
        }}
        onCancel={() => setRemoving(null)}
      />
    )}
    </>
  );
}
