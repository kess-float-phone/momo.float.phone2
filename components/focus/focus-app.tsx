// components/focus/focus-app.tsx — 專注：番茄鐘陪伴。以結束時間為準，切換 App 或重新整理都不會走掉。
"use client";

import { useCallback, useEffect, useState } from "react";
import { Coffee, Pause, Play, Timer, UsersRound, X } from "lucide-react";
import { PageShell } from "@/components/ui/page-shell";
import { RollingNumber } from "@/components/ui/rolling-number";
import { loadCharacters } from "@/lib/character-storage";
import { pickDefaultCharacterId } from "@/lib/recent-character";
import { useVisibleInterval } from "@/lib/use-visible-timer";
import {
  FOCUS_BREAK_MINUTES,
  FOCUS_DURATIONS,
  FOCUS_UPDATED_EVENT,
  completeFocusSession,
  elapsedRatio,
  fireFocusMoment,
  giveUpFocusSession,
  loadFocusHistory,
  loadFocusSession,
  pauseFocusSession,
  remainingMs,
  resumeFocusSession,
  sayFocusEnd,
  startFocusSession,
  summarizeFocus,
  type FocusHistoryEntry,
  type FocusSession,
} from "@/lib/focus";

type CharLite = { id: string; name: string };

const RING_R = 88;
const RING_C = 2 * Math.PI * RING_R;
const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

function formatClock(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function FocusApp({ onClose }: { onClose: () => void }) {
  const [chars, setChars] = useState<CharLite[]>([]);
  const [charId, setCharId] = useState("");
  const [minutes, setMinutes] = useState(25);
  const [session, setSession] = useState<FocusSession | null>(null);
  const [history, setHistory] = useState<FocusHistoryEntry[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [done, setDone] = useState<{ minutes: number; characterId: string; line: string } | null>(null);

  const refresh = useCallback(() => {
    setSession(loadFocusSession());
    setHistory(loadFocusHistory());
  }, []);

  useEffect(() => {
    const list = loadCharacters().map(c => ({ id: c.id, name: c.name }));
    setChars(list);
    const active = loadFocusSession();
    setCharId(active?.characterId && list.some(c => c.id === active.characterId) ? active.characterId : pickDefaultCharacterId(list));
    if (active) setMinutes(active.phase === "focus" ? active.minutes : 25);
    refresh();
    window.addEventListener(FOCUS_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(FOCUS_UPDATED_EVENT, refresh);
  }, [refresh]);

  const tick = useCallback(() => {
    const t = Date.now();
    setNow(t);
    const s = loadFocusSession();
    if (!s || s.endAt === null) return;
    if (t >= s.endAt) {
      const finished = completeFocusSession(s.id, s.endAt);
      refresh();
      if (finished) {
        setDone({ minutes: finished.minutes, characterId: finished.characterId, line: "" });
        void sayFocusEnd(finished).then(line => setDone(d => (d && d.characterId === finished.characterId ? { ...d, line } : d)));
      }
      return;
    }
    if (s.phase !== "focus") return;
    if (!s.fired.start) void fireFocusMoment(s.id, "start");
    else if (!s.fired.half && elapsedRatio(s, t) >= 0.5) void fireFocusMoment(s.id, "half");
  }, [refresh]);

  useVisibleInterval(tick, 1000);
  useEffect(() => { tick(); }, [tick]);

  const start = (phase: "focus" | "break", mins: number) => {
    if (!charId) return;
    setDone(null);
    startFocusSession(charId, mins, phase);
    refresh();
    tick();
  };

  const running = session !== null;
  const paused = running && session.endAt === null;
  const charName = chars.find(c => c.id === (session?.characterId ?? charId))?.name ?? "";
  const ratio = session ? elapsedRatio(session, now) : 0;
  const shownMs = session ? remainingMs(session, now) : minutes * 60_000;
  const line = session ? (session.lines.half ?? session.lines.start ?? "") : done?.line ?? "";
  const summary = summarizeFocus(history);
  const weekMinutes = summary.days.reduce((sum, day) => sum + day.minutes, 0);
  const peak = Math.max(1, ...summary.days.map(d => d.minutes));

  return (
    <PageShell title="專注" onBack={onClose}>
      <div className="focus-body motion-stack">
        <div className="focus-card focus-clock">
          <div className="focus-sky">
            <svg className="focus-orbit" viewBox="0 0 360 240" aria-hidden="true" fill="none">
              <ellipse cx="180" cy="120" rx="174" ry="65" transform="rotate(-20 180 120)" stroke="currentColor" opacity=".32" />
              <ellipse cx="180" cy="120" rx="169" ry="73" transform="rotate(22 180 120)" stroke="currentColor" strokeDasharray="2 5" opacity=".5" />
              <circle cx="340" cy="58" r="4" fill="currentColor" />
              <circle cx="33" cy="65" r="2.5" fill="currentColor" />
              <path d="M42 135Q43 144 52 145Q43 146 42 155Q41 146 32 145Q41 144 42 135M314 113l2 6 6 2-6 2-2 6-2-6-6-2 6-2Z" fill="currentColor" />
            </svg>
            <div className="focus-ring" data-phase={session?.phase ?? "idle"} data-paused={paused ? "1" : "0"}>
              <svg viewBox="0 0 200 200" className="focus-ring-svg" aria-hidden="true">
                {/* 刻度盤：跟著時間慢慢轉，頂端的指針不動 */}
                <g className="focus-dial" style={{ transform: `rotate(${-360 * ratio}deg)` }}>
                  <circle className="focus-dial-minor" cx="100" cy="100" r="74" fill="none" strokeWidth="5" pathLength="60" strokeDasharray="0.16 0.84" />
                  <circle className="focus-dial-major" cx="100" cy="100" r="72" fill="none" strokeWidth="9" pathLength="12" strokeDasharray="0.05 0.95" />
                </g>
                <path className="focus-dial-hand" d="M100 20 l4 9 h-8 z" />
                <circle className="focus-ring-track" cx="100" cy="100" r={RING_R} fill="none" strokeWidth="10" />
                <circle
                  className="focus-ring-bar"
                  cx="100"
                  cy="100"
                  r={RING_R}
                  fill="none"
                  strokeWidth="10"
                  strokeLinecap="round"
                  strokeDasharray={RING_C}
                  strokeDashoffset={RING_C * (1 - ratio)}
                  transform="rotate(-90 100 100)"
                />
              </svg>
              <div className="focus-ring-center">
                <span className="focus-phase" role="status">
                  {paused ? <Pause size={15} aria-hidden="true" /> : session?.phase === "break" ? <Coffee size={16} aria-hidden="true" /> : <Timer size={16} aria-hidden="true" />}
                  {!running ? "準備好了" : paused ? "先停一下" : session.phase === "focus" ? "專注中" : "休息中"}
                </span>
                <RollingNumber className="focus-time" value={formatClock(shownMs)} />
                {session && (
                  <span className="focus-progress">{Math.floor(ratio * 100)}% · {session.minutes} 分鐘</span>
                )}
              </div>
            </div>
          </div>

          {(line || (done && !running)) && (
            <p className="focus-line">
              {done && !running && !line ? "辛苦了。" : `${charName ? `${charName}：` : ""}${line}`}
            </p>
          )}
          {done && !running && (
            <p className="focus-hint">這 {done.minutes} 分鐘算你的，喝口水吧</p>
          )}

          {!running && (
            <>
              <div className="focus-field">
                <span className="focus-label">專注多久</span>
                <div className="focus-chips">
                  {FOCUS_DURATIONS.map(m => (
                    <button key={m} type="button" className="focus-chip" aria-pressed={minutes === m} onClick={() => setMinutes(m)}>
                      {m} 分鐘
                    </button>
                  ))}
                </div>
                <p className="focus-hint">做完休息 {FOCUS_BREAK_MINUTES} 分鐘，像一杯茶的時間</p>
              </div>
              <div className="focus-field focus-companion">
                <label className="focus-label" htmlFor="focus-companion"><UsersRound size={17} aria-hidden="true" />陪你的人</label>
                {chars.length === 0 ? (
                  <p className="focus-hint">還沒有角色，先到「角色」建一個</p>
                ) : (
                  <select id="focus-companion" className="focus-input" value={charId} onChange={e => setCharId(e.target.value)}>
                    {chars.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                )}
              </div>
              <div className="focus-actions">
                <button type="button" className="focus-btn focus-btn-primary motion-press" disabled={!charId} onClick={() => start("focus", minutes)}><Play size={17} aria-hidden="true" />開始</button>
                {done && (
                  <button type="button" className="focus-btn" disabled={!charId} onClick={() => start("break", FOCUS_BREAK_MINUTES)}>
                    <Coffee size={17} aria-hidden="true" />休息 {FOCUS_BREAK_MINUTES} 分鐘
                  </button>
                )}
              </div>
            </>
          )}

          {running && (
            <div className="focus-actions">
              <button
                type="button"
                className="focus-btn focus-btn-primary motion-press"
                onClick={() => { if (paused) resumeFocusSession(); else pauseFocusSession(); refresh(); tick(); }}
              >
                {paused ? <Play size={17} aria-hidden="true" /> : <Pause size={17} aria-hidden="true" />}
                {paused ? "繼續" : "暫停"}
              </button>
              <button type="button" className="focus-btn" onClick={() => { giveUpFocusSession(); refresh(); }}>
                <X size={17} aria-hidden="true" />
                {session.phase === "focus" ? "放棄" : "不休息了"}
              </button>
            </div>
          )}
        </div>

        <div className="focus-card focus-history">
          <div className="focus-row">
            <div>
              <h3 className="focus-title">今天</h3>
              <span className="focus-total">{summary.today} 分鐘</span>
            </div>
            <div>
              <p className="focus-hint">最近 7 天</p>
              <span className="focus-total">{weekMinutes} 分鐘</span>
            </div>
          </div>
          <div className="focus-bars">
            {summary.days.map(d => {
              const wd = WEEKDAYS[new Date(`${d.date}T00:00:00`).getDay()];
              return (
                <div key={d.date} className="focus-bar-col" title={`${d.date}：${d.minutes} 分鐘`}>
                  <span className="focus-bar-value">{d.minutes}</span>
                  <div className="focus-bar-track">
                    <div className="focus-bar-fill" style={{ transform: `scaleY(${d.minutes / peak})` }} />
                  </div>
                  <span className="focus-bar-label">{wd}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </PageShell>
  );
}
