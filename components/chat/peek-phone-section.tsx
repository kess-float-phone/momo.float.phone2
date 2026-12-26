"use client";

// 私聊聊天資訊 → 他查你的手機：預設關閉、逐項勾選來源；手動按下才會執行。本體角色與沒綁私聊 API 的角色不顯示。
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Smartphone, Lock } from "lucide-react";
import {
  PEEK_SOURCE_DESCS,
  PEEK_SOURCE_IDS,
  PEEK_SOURCE_LABELS,
  PEEK_UPDATED_EVENT,
  canPeek,
  finishPeek,
  generatePeek,
  getPeekPrefs,
  loadPeekHistory,
  pushPeekFailure,
  setPeekPrefs,
  PEEK_FAIL_LINE,
  type PeekRecord,
  type PeekSourceId,
  type PeekStep,
} from "@/lib/peek-phone";

const STEP_MS = 1500;

type SheetState = { steps: PeekStep[]; closing: string; live: boolean };

function PeekSheet({
  state, onLock, onClose, onDone,
}: {
  state: SheetState;
  onLock: () => void;
  onClose: () => void;
  onDone: (shown: PeekStep[], grabbed: boolean) => void;
}) {
  // shown = 已顯示的步驟數；phase 0=「打開了」 1=「看到」 2=「他說」
  const [shown, setShown] = useState(0);
  const [phase, setPhase] = useState(0);
  const [finished, setFinished] = useState<null | "done" | "grabbed">(null);
  const doneRef = useRef(false);
  const total = state.steps.length;

  const finish = (kind: "done" | "grabbed", count: number) => {
    if (doneRef.current) return;
    doneRef.current = true;
    setFinished(kind);
    if (state.live) onDone(state.steps.slice(0, count), kind === "grabbed");
  };

  useEffect(() => {
    if (finished) return;
    if (shown >= total) {
      const t = window.setTimeout(() => finish("done", total), STEP_MS);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(() => {
      if (phase < 2) setPhase(phase + 1);
      else { setShown(shown + 1); setPhase(0); }
    }, STEP_MS / 3);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, phase, finished, total]);

  const visible = state.steps.slice(0, Math.min(shown + 1, total));
  // 聊天資訊有天空時放進同一頁，跟其他彈窗同一種淡玻璃（styles/chat-info-art.css）
  const sky = document.querySelector(".chat-info-sky");
  return createPortal(
    <div className={sky ? "peek-sheet-overlay modal-overlay" : "peek-sheet-overlay"} role="dialog" aria-label="他查你的手機">
      <div className={sky ? "peek-sheet modal-dialog" : "peek-sheet"}>
        <div className="peek-sheet-bar">
          <span className="peek-sheet-title">他拿著你的手機</span>
          <button type="button" className="peek-sheet-lock" onClick={onLock} aria-label="上鎖，不再讓他看">
            <Lock size={14} /> 上鎖
          </button>
        </div>
        <div className="peek-sheet-screen">
          {visible.map((s, i) => {
            const current = i === shown && !finished;
            const p = current ? phase : 2;
            return (
              <div key={i} className="peek-step">
                <div className="peek-step-open">他打開了 {PEEK_SOURCE_LABELS[s.app]}…</div>
                {p >= 1 && <div className="peek-step-saw">看到：{s.saw}</div>}
                {p >= 2 && <div className="peek-step-says">他說：{s.says}</div>}
              </div>
            );
          })}
          {finished === "grabbed" && <div className="peek-step-end">你把手機搶回來了</div>}
          {finished === "done" && <div className="peek-step-end">「{state.closing}」</div>}
        </div>
        <div className="peek-sheet-actions">
          {finished ? (
            <button type="button" className="ui-btn ui-btn-primary" onClick={onClose}>關上</button>
          ) : (
            <button type="button" className="peek-grab-btn" onClick={() => finish("grabbed", Math.min(shown + (phase >= 1 ? 1 : 0), total))}>
              搶回來
            </button>
          )}
        </div>
      </div>
    </div>,
    sky ?? document.body,
  );
}

export function PeekPhoneSection({ characterId, accent }: { characterId: string; accent: string }) {
  const [prefs, setPrefs] = useState(() => getPeekPrefs(characterId));
  const [history, setHistory] = useState<PeekRecord[]>(() => loadPeekHistory(characterId));
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const refresh = () => {
      setPrefs(getPeekPrefs(characterId));
      setHistory(loadPeekHistory(characterId));
    };
    refresh();
    window.addEventListener(PEEK_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(PEEK_UPDATED_EVENT, refresh);
  }, [characterId]);

  if (!canPeek(characterId)) return null;

  const toggleSource = (id: PeekSourceId) => {
    const next = prefs.sources.includes(id) ? prefs.sources.filter(s => s !== id) : [...prefs.sources, id];
    setPeekPrefs(characterId, { ...prefs, sources: next });
  };

  const start = async () => {
    if (busy) return;
    setBusy(true);
    setMessage("");
    const result = await generatePeek(characterId);
    setBusy(false);
    if (!result.ok) {
      if (result.reason === "empty") {
        setMessage("勾選的項目目前沒有內容可看");
      } else {
        setMessage(PEEK_FAIL_LINE);
        pushPeekFailure(characterId);
      }
      return;
    }
    setSheet({ steps: result.steps, closing: result.closing, live: true });
  };

  return (
    <>
      <div className="px-4 pt-3 pb-2 ts-12 font-medium text-[var(--c-text-title)] opacity-80">他查你的手機</div>
      <div className="menu-group">
        <div className="menu-item">
          <span className="chat-info-icon" style={{ "--icon-color": accent } as CSSProperties}>
            <Smartphone size={22} strokeWidth={1.75} />
          </span>
          <div className="menu-label-group">
            <span className="menu-label">讓他翻你的手機</span>
            <span className="menu-desc">只在你按下去時才看，不含其他角色的聊天</span>
          </div>
          <div className="menu-right">
            <button
              type="button"
              className={`ui-btn ${prefs.enabled ? "ui-btn-primary" : "ui-btn-ghost"}`}
              aria-pressed={prefs.enabled}
              onClick={() => setPeekPrefs(characterId, { ...prefs, enabled: !prefs.enabled })}
            >
              {prefs.enabled ? "開" : "關"}
            </button>
          </div>
        </div>
        {prefs.enabled && (
          <>
            <div className="px-4 pt-2 pb-1 ts-12 opacity-70">他可以看哪些</div>
            {PEEK_SOURCE_IDS.map(id => (
              <label key={id} className="menu-item peek-source-item">
                <div className="menu-label-group">
                  <span className="menu-label">{PEEK_SOURCE_LABELS[id]}</span>
                  <span className="menu-desc">{PEEK_SOURCE_DESCS[id]}</span>
                </div>
                <div className="menu-right">
                  <input type="checkbox" checked={prefs.sources.includes(id)} onChange={() => toggleSource(id)} />
                </div>
              </label>
            ))}
            <div className="menu-item">
              <div className="menu-label-group">
                <span className="menu-label">讓他看看我的手機</span>
                {message && <span className="menu-desc">{message}</span>}
              </div>
              <div className="menu-right">
                <button
                  type="button"
                  className="ui-btn ui-btn-primary"
                  disabled={busy || prefs.sources.length === 0}
                  onClick={start}
                >
                  {busy ? "他正在拿手機…" : "遞給他"}
                </button>
              </div>
            </div>
          </>
        )}
        {history.length > 0 && (
          <>
            <div className="px-4 pt-2 pb-1 ts-12 opacity-70">看過的紀錄</div>
            {history.map(r => (
              <button
                key={r.id}
                type="button"
                className="menu-item peek-history-item"
                onClick={() => setSheet({ steps: r.steps, closing: r.closing, live: false })}
              >
                <div className="menu-label-group">
                  <span className="menu-label">
                    {new Date(r.at).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}
                    {r.grabbed ? "・被搶回" : ""}
                  </span>
                  <span className="menu-desc">{[...new Set(r.steps.map(s => PEEK_SOURCE_LABELS[s.app]))].join("、")}</span>
                </div>
              </button>
            ))}
          </>
        )}
      </div>
      {sheet && (
        <PeekSheet
          key={sheet.live ? "live" : sheet.closing + sheet.steps.length}
          state={sheet}
          onClose={() => setSheet(null)}
          onLock={() => {
            setPeekPrefs(characterId, { ...getPeekPrefs(characterId), enabled: false });
            setSheet(null);
          }}
          onDone={(shown, grabbed) => finishPeek(characterId, shown, sheet.closing, grabbed)}
        />
      )}
    </>
  );
}
