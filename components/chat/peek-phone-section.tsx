"use client";

import { SettingRow } from "@/components/ui/setting-row";
// 私聊聊天資訊 → 他查你的手機：預設關閉、逐項勾選來源；手動按下才會執行。本體角色與沒綁私聊 API 的角色不顯示。
import { ErrorText } from "@/components/ui/error-text";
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
  isRemotePeek,
  peekFailLine,
  type PeekGenResult,
  type PeekRecord,
  type PeekSourceId,
  type PeekStep,
} from "@/lib/peek-phone";
import { isGenerationRunning } from "@/lib/generation-runs";

const STEP_MS = 1500;

type SheetState = { steps: PeekStep[]; closing: string; live: boolean; grabbed?: boolean; remote?: boolean };
/** 誰在看：收尾只寫進他的私聊，不看現在畫面是誰 */
type OpenSheet = SheetState & { characterId: string };

/** 停在哪一刻：只打開 0、看到 1、說了 2。被搶回的紀錄最後一步可能只播到一半 */
const lastPhaseOf = (step: PeekStep | undefined): number => !step?.saw ? 0 : !step.says ? 1 : 2;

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
    if (!state.live) return;
    // 被搶回：正在播的那一步只留看得到的部分
    const played = kind === "done" ? state.steps.slice(0, count) : [
      ...state.steps.slice(0, shown),
      ...(shown < total ? [{ ...state.steps[shown], saw: phase >= 1 ? state.steps[shown].saw : "", says: phase >= 2 ? state.steps[shown].says : "" }] : []),
    ];
    onDone(played, kind === "grabbed");
  };

  useEffect(() => {
    if (finished) return;
    if (shown >= total) {
      const t = window.setTimeout(() => finish(state.grabbed ? "grabbed" : "done", total), STEP_MS);
      return () => window.clearTimeout(t);
    }
    // 重播被搶回的紀錄：停在搶回的那一刻，不出收尾
    if (state.grabbed && shown === total - 1 && phase >= lastPhaseOf(state.steps[shown])) {
      const t = window.setTimeout(() => finish("grabbed", total), STEP_MS / 3);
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
          <span className="peek-sheet-title">{state.remote ? "他在看你分享的畫面" : "他拿著你的手機"}</span>
          <button type="button" className="peek-sheet-lock" onClick={onLock} aria-label="上鎖，不再讓他看">
            <Lock size={14} /> 上鎖
          </button>
        </div>
        <div className="peek-sheet-screen">
          {visible.map((s, i) => {
            const current = i === shown && !finished;
            const p = current ? phase : i < shown ? 2 : finished === "grabbed" ? phase : 2;
            return (
              <div key={i} className="peek-step">
                <div className="peek-step-open">{state.remote ? "你分享了" : "他打開了"} {PEEK_SOURCE_LABELS[s.app]}…</div>
                {p >= 1 && s.saw && <div className="peek-step-saw">看到：{s.saw}</div>}
                {p >= 2 && s.says && <div className="peek-step-says">他說：{s.says}</div>}
              </div>
            );
          })}
          {finished === "grabbed" && <div className="peek-step-end">{state.remote ? "你停止分享畫面了" : "你把手機搶回來了"}</div>}
          {finished === "done" && state.closing && <div className="peek-step-end">「{state.closing}」</div>}
        </div>
        <div className="peek-sheet-actions">
          {finished ? (
            <button type="button" className="ui-btn ui-btn-primary" onClick={onClose}>關上</button>
          ) : (
            <button type="button" className="peek-grab-btn" onClick={() => finish("grabbed", total)}>
              {state.remote ? "停止分享" : "搶回來"}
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
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  // 換人、離開、關掉都加一：晚回來的那次對不上就不顯示
  const runRef = useRef(0);

  const waitFor = async (job: Promise<PeekGenResult>, mine: boolean) => {
    const run = ++runRef.current;
    setBusy(true);
    setMessage("");
    const result = await job;
    const here = run === runRef.current;
    if (here) setBusy(false);
    // 等的時候已經關掉：不再打開給他看
    const now = getPeekPrefs(characterId);
    if (!now.enabled || (!result.ok && result.reason === "off")) return;
    if (!result.ok && result.reason === "failed" && mine) pushPeekFailure(characterId);
    if (!here) return;
    if (!result.ok) {
      const line = peekFailLine(characterId);
      setMessage(result.reason === "empty" ? "勾選的項目目前沒有內容可看" : result.why ? line.replace("（這次沒連上）", `：${result.why}`) : line);
      return;
    }
    // 等的時候取消勾選的不給看；收尾可能提到它，也不留
    const steps = result.steps.filter(step => now.sources.includes(step.app));
    const cut = steps.length < result.steps.length;
    if (cut && !steps.length) return;
    setSheet({ characterId, steps, closing: cut ? "" : result.closing, live: true, remote: isRemotePeek(characterId) });
  };

  useEffect(() => {
    const refresh = () => {
      const next = getPeekPrefs(characterId);
      setPrefs(next);
      setHistory(loadPeekHistory(characterId));
      if (next.enabled) return;
      runRef.current += 1;
      setBusy(false);
      setSheet(current => current?.live ? null : current);
    };
    setBusy(false);
    setMessage("");
    setSheet(null);
    refresh();
    // 離開前遞出去的還在等：接同一次，不再送
    if (isGenerationRunning(`peek:${characterId}`)) void waitFor(generatePeek(characterId), false);
    window.addEventListener(PEEK_UPDATED_EVENT, refresh);
    return () => {
      runRef.current += 1;
      window.removeEventListener(PEEK_UPDATED_EVENT, refresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [characterId]);

  if (!canPeek(characterId)) return null;
  const remote = isRemotePeek(characterId);

  const toggleSource = (id: PeekSourceId) => {
    const next = prefs.sources.includes(id) ? prefs.sources.filter(s => s !== id) : [...prefs.sources, id];
    setPeekPrefs(characterId, { ...prefs, sources: next });
  };

  const start = () => busy ? undefined : waitFor(generatePeek(characterId), true);

  return (
    <>
      <div className="menu-group">
        <p className="menu-group-title">{remote ? "分享手機畫面給他" : "他查你的手機"}</p>
        <SettingRow icon={<span className="chat-info-icon" style={{ "--icon-color": accent } as CSSProperties}>
            <Smartphone size={22} strokeWidth={1.75} />
          </span>} label={remote ? "讓他看你的畫面" : "讓他翻你的手機"} desc="只在你按下去時才看，不含其他角色的聊天">
<button
              type="button"
              className={`ui-btn ${prefs.enabled ? "ui-btn-primary" : "ui-btn-ghost"}`}
              aria-pressed={prefs.enabled}
              onClick={() => setPeekPrefs(characterId, { ...prefs, enabled: !prefs.enabled })}
            >
              {prefs.enabled ? "開" : "關"}
            </button>
</SettingRow>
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
                <span className="menu-label">{remote ? "分享畫面給他看" : "讓他看看我的手機"}</span>
                {message && <span className="menu-desc"><ErrorText text={message} comeBack /></span>}
              </div>
              <div className="menu-right">
                <button
                  type="button"
                  className="ui-btn ui-btn-primary"
                  disabled={busy || prefs.sources.length === 0}
                  onClick={start}
                >
                  {remote ? (busy ? "正在分享…" : "分享") : busy ? "他正在拿手機…" : "遞給他"}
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
                onClick={() => setSheet({ characterId, steps: r.steps, closing: r.grabbed ? "" : r.closing, live: false, grabbed: r.grabbed, remote: r.remote })}
              >
                <div className="menu-label-group">
                  <span className="menu-label">
                    {new Date(r.at).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}
                    {r.grabbed ? (r.remote ? "・停止分享" : "・被搶回") : ""}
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
          key={sheet.live ? "live" : `${sheet.closing}${sheet.steps.length}${sheet.grabbed}`}
          state={sheet}
          onClose={() => setSheet(null)}
          onLock={() => {
            setPeekPrefs(characterId, { ...getPeekPrefs(characterId), enabled: false });
            setSheet(null);
          }}
          onDone={(shown, grabbed) => finishPeek(sheet.characterId, shown, sheet.closing, grabbed)}
        />
      )}
    </>
  );
}
