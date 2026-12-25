// components/focus/focus-app.tsx — 專注：番茄鐘陪伴。以結束時間為準，切換 App 或重新整理都不會走掉。
"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, Coffee, Pause, Play, UserRound } from "lucide-react";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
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

type CharLite = { id: string; name: string; avatar: string | null };

const ARC_R = 148;
const ARC_C = 2 * Math.PI * ARC_R;
const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

function formatClock(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** 每 6 度一格，每 5 格一條長的；座標先算好，不必每秒重算。 */
function tickPath(major: boolean): string {
  let d = "";
  for (let i = 0; i < 60; i += 1) {
    if ((i % 5 === 0) !== major) continue;
    const a = (i * Math.PI) / 30;
    const inner = major ? 125.5 : 131.5;
    d += `M${(150 + 138.5 * Math.sin(a)).toFixed(2)} ${(150 - 138.5 * Math.cos(a)).toFixed(2)}L${(150 + inner * Math.sin(a)).toFixed(2)} ${(150 - inner * Math.cos(a)).toFixed(2)}`;
  }
  return d;
}
const MINOR_TICKS = tickPath(false);
const MAJOR_TICKS = tickPath(true);

/** 錶盤自己每秒更新，外面整頁不跟著重畫；沒在走的時候連計時都停。 */
function FocusClock({ session, minutes, done, onTick }: { session: FocusSession | null; minutes: number; done: boolean; onTick: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  const going = session !== null && session.endAt !== null;
  useLayoutEffect(() => { setNow(Date.now()); }, [session?.id, session?.endAt]);
  useVisibleInterval(() => { setNow(Date.now()); onTick(); }, 1000, going);

  const paused = session !== null && !going;
  const ratio = session ? elapsedRatio(session, now) : 0;
  const shownMs = session ? Math.min(remainingMs(session, now), session.minutes * 60_000) : minutes * 60_000;
  // 指針尖端走到下半圈會落在深色雲海上，那一段跟著提亮
  const lift = Math.min(1, Math.max(0, (-Math.cos(ratio * 2 * Math.PI) - 0.5) * 4));

  return (
    <div className="fcs-clock" data-phase={session?.phase ?? "idle"} data-going={going ? "1" : "0"} data-paused={paused ? "1" : "0"} style={{ ["--lift" as string]: `${Math.round(lift * 100)}%` }}>
      <svg viewBox="0 0 300 300" className="fcs-dial" aria-hidden="true">
        <defs>
          <linearGradient id="fcs-rim" x1="0.1" y1="0" x2="0.9" y2="1">
            <stop offset="0" stopColor="#fff" stopOpacity="0.95" />
            <stop offset="0.35" stopColor="#fff" stopOpacity="0.8" />
            <stop offset="0.62" stopColor="#fff" stopOpacity="0.5" />
            <stop offset="0.82" stopColor="#fff" stopOpacity="0.95" />
            <stop offset="1" stopColor="#fff" stopOpacity="0.7" />
          </linearGradient>
          <linearGradient id="fcs-hand" gradientUnits="userSpaceOnUse" x1="0" y1="12" x2="0" y2="77">
            <stop offset="0" className="fcs-hand-tip" />
            <stop offset="1" className="fcs-hand-tail" />
          </linearGradient>
          <radialGradient id="fcs-glow">
            <stop offset="0" stopColor="#ffe3bd" stopOpacity="0.85" />
            <stop offset="1" stopColor="#ffe3bd" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle className="fcs-glass" cx="150" cy="150" r="147" />
        <circle className="fcs-rim" cx="150" cy="150" r="148.6" stroke="url(#fcs-rim)" />
        <circle className="fcs-rim-inner" cx="150.6" cy="149.4" r="145" />
        <path className="fcs-ticks" d={MINOR_TICKS} />
        <path className="fcs-ticks fcs-ticks-major" d={MAJOR_TICKS} />
        {session && (
          <circle className="fcs-arc" cx="150" cy="150" r={ARC_R} strokeDasharray={ARC_C} strokeDashoffset={ARC_C * (1 - ratio)} transform="rotate(-90 150 150)" />
        )}
        <g className="fcs-hand" transform={`rotate(${(ratio * 360).toFixed(2)} 150 150)`}>
          {/* 直線的外框寬度是 0，漸層用 rect 才畫得出來；走動時短一點，橫過來才不會碰到數字 */}
          <rect x="149" y="12" width="2" height={session ? 50 : 65} rx="1" fill="url(#fcs-hand)" />
          <circle cx="150" cy="10.5" r="9" fill="url(#fcs-glow)" />
          <circle className="fcs-hand-dot" cx="150" cy="10.5" r="2.9" />
        </g>
      </svg>
      <div className="fcs-face-text">
        <span className="fcs-phase" role="status">
          {!session ? (done ? "完成了" : "準備好了") : paused ? "先停一下" : session.phase === "focus" ? "專注中" : "休息中"}
        </span>
        <RollingNumber className="fcs-time" value={formatClock(shownMs)} />
        {session && <span className="fcs-progress">{Math.floor(ratio * 100)}% · {session.minutes} 分鐘</span>}
      </div>
    </div>
  );
}

/** 陪你的人：頭像、名字和 TA 說的話 */
function Companion({ char, line }: { char: CharLite | undefined; line: string }) {
  if (!char && !line) return null;
  return (
    <div className="fcs-with">
      {char && (
        <span className="fcs-avatar" aria-hidden="true">
          {char.avatar ? <img src={char.avatar} alt="" /> : Array.from(char.name)[0]}
        </span>
      )}
      {char && <span className="fcs-with-name">{char.name}</span>}
      {line && <p className="fcs-line">{line}</p>}
    </div>
  );
}

export function FocusApp({ onClose }: { onClose: () => void }) {
  const [chars, setChars] = useState<CharLite[]>([]);
  const [charId, setCharId] = useState("");
  const [minutes, setMinutes] = useState(25);
  const [session, setSession] = useState<FocusSession | null>(null);
  const [history, setHistory] = useState<FocusHistoryEntry[]>([]);
  const [done, setDone] = useState<{ minutes: number; characterId: string; line: string } | null>(null);
  const [showWeek, setShowWeek] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const weekRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(() => {
    setSession(loadFocusSession());
    setHistory(loadFocusHistory());
  }, []);

  useEffect(() => {
    const list = loadCharacters().map(c => ({ id: c.id, name: c.name, avatar: c.avatar }));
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

  useEffect(() => { tick(); }, [tick]);

  // 內容往上捲時頂欄補上天空色，標題才不會跟內容疊在一起
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const onScroll = () => setScrolled(el.scrollTop > 4);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => { if (showWeek) weekRef.current?.scrollIntoView({ block: "end" }); }, [showWeek]);

  const start = (phase: "focus" | "break", mins: number) => {
    if (!charId) return;
    setDone(null);
    startFocusSession(charId, mins, phase);
    refresh();
    tick();
  };

  const running = session !== null;
  const paused = running && session.endAt === null;
  const companion = chars.find(c => c.id === (session?.characterId ?? done?.characterId ?? charId));
  const line = session ? (session.lines.half ?? session.lines.start ?? "") : done?.line ?? "";
  const summary = summarizeFocus(history);
  const weekMinutes = summary.days.reduce((sum, day) => sum + day.minutes, 0);
  const peak = Math.max(1, ...summary.days.map(d => d.minutes));

  return (
    <PageShell title="專注" onBack={onClose} className={`fcs-page${scrolled ? " is-scrolled" : ""}`} bodyRef={bodyRef}>
      <div className="fcs-sheet">
        <ArtBackdrop src="/art/chat/sky-focus.webp" tone="#93acd6" className="fcs-sky" />
        <FocusClock session={session} minutes={minutes} done={done !== null} onTick={tick} />

        <div className="fcs-mid" data-running={running ? "1" : "0"}>
          {(running || done) && <Companion char={companion} line={line || (done && !running ? "辛苦了。" : "")} />}
          {!running && (
            <>
              <div className="fcs-chips" role="group" aria-label="專注多久">
                {FOCUS_DURATIONS.map(m => (
                  <button key={m} type="button" className="fcs-chip" aria-pressed={minutes === m} onClick={() => setMinutes(m)}>
                    <span>{m} 分鐘</span>
                  </button>
                ))}
              </div>
              <p className="fcs-hint">{done ? `這 ${done.minutes} 分鐘算你的，喝口水吧` : `做完休息 ${FOCUS_BREAK_MINUTES} 分鐘`}</p>
              <div className="fcs-pick">
                <UserRound size={22} strokeWidth={1.2} aria-hidden="true" />
                <label htmlFor="fcs-companion">陪你的人</label>
                {chars.length === 0 ? (
                  <span className="fcs-pick-empty">還沒有角色，先到「角色」建一個</span>
                ) : (
                  <>
                    <select id="fcs-companion" value={charId} onChange={e => setCharId(e.target.value)}>
                      {chars.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                    <ChevronDown className="fcs-pick-arrow" size={15} strokeWidth={1.2} aria-hidden="true" />
                  </>
                )}
              </div>
            </>
          )}
        </div>

        {running ? (
          <div className="fcs-actions">
            <button
              type="button"
              className="fcs-btn"
              onClick={() => { if (paused) resumeFocusSession(); else pauseFocusSession(); refresh(); tick(); }}
            >
              {paused ? <Play size={16} fill="currentColor" strokeWidth={0} aria-hidden="true" /> : <Pause size={14} fill="currentColor" strokeWidth={1} aria-hidden="true" />}
              {paused ? "繼續" : "暫停"}
            </button>
            <button type="button" className="fcs-btn fcs-btn-quiet" onClick={() => { giveUpFocusSession(); refresh(); }}>
              {session.phase === "focus" ? "放棄" : "不休息了"}
            </button>
          </div>
        ) : (
          <div className="fcs-actions">
            <button type="button" className="fcs-btn" disabled={!charId} onClick={() => start("focus", minutes)}>
              <Play size={16} fill="currentColor" strokeWidth={0} aria-hidden="true" />開始
            </button>
            {done && (
              <button type="button" className="fcs-btn fcs-btn-quiet" disabled={!charId} onClick={() => start("break", FOCUS_BREAK_MINUTES)}>
                <Coffee size={16} strokeWidth={1.2} aria-hidden="true" />休息 {FOCUS_BREAK_MINUTES} 分鐘
              </button>
            )}
          </div>
        )}

        <button type="button" className="fcs-stats" aria-expanded={showWeek} aria-label={`今天 ${summary.today} 分鐘，最近 7 天 ${weekMinutes} 分鐘，看每天`} onClick={() => setShowWeek(v => !v)}>
          <span><small>今天</small>{summary.today} 分鐘</span>
          <span><small>最近 7 天<ChevronDown size={12} strokeWidth={1.2} aria-hidden="true" /></small>{weekMinutes} 分鐘</span>
        </button>
        {showWeek && (
          <div className="fcs-week" ref={weekRef}>
            {summary.days.map(d => {
              const wd = WEEKDAYS[new Date(`${d.date}T00:00:00`).getDay()];
              return (
                <div key={d.date} className="fcs-day" title={`${d.date}：${d.minutes} 分鐘`}>
                  <span>{d.minutes}</span>
                  <i aria-hidden="true"><b style={{ transform: `scaleY(${d.minutes / peak})` }} /></i>
                  <span>{wd}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </PageShell>
  );
}
