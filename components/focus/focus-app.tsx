// components/focus/focus-app.tsx — 專注：番茄鐘陪伴。以結束時間為準，切換 App 或重新整理都不會走掉。
"use client";

import { firstChar } from "@/lib/first-char";
import { goAndComeBack } from "@/lib/mascot-events";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ChevronDown, ChevronRight, Coffee, Pause, Play, UserRound } from "lucide-react";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { OwnCSS, type InkSpot } from "@/components/ui/own-css";
import { PageShell } from "@/components/ui/page-shell";
import { useOwnPage } from "@/components/ui/use-own-page";
import { loadCharacters } from "@/lib/character-storage";
import { visibleCharacters } from "@/lib/character-view";
import { useVisibleCharacters } from "@/components/ui/use-character-view";
import { NoOneHere } from "@/components/ui/no-one-here";
import { localDateString } from "@/lib/future-letters";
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

/** 使用者替這幾塊鋪了底、沒改字色時，要自己選深字或淺字（顏色怎麼用寫在 focus.css 最後一段） */
const INK_SPOTS: Record<string, InkSpot> = {
  head: { at: [".page-header"] },
  body: { at: [".fcs-sheet", ".page-body"] },
  card: { at: [], paint: "card" },
  btn: { at: [".fcs-btn"] },
};

const ARC_R = 148.4;
const ARC_C = 2 * Math.PI * ARC_R;
const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

function formatClock(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** 每格刻度的粗細（1/100px），照設計圖逐格量的：上緣和正下方稍粗，兩側細。 */
const TICK_WIDTHS = [86, 77, 84, 74, 74, 90, 64, 64, 68, 67, 85, 79, 63, 63, 63, 88, 69, 61, 44, 58, 68, 66, 59, 59, 54, 67, 64, 54, 59, 65, 92, 63, 69, 63, 65, 70, 65, 60, 56, 58, 76, 64, 60, 67, 76, 90, 68, 67, 66, 73, 83, 61, 69, 74, 74, 75, 80, 81, 78, 75];
const TICKS = TICK_WIDTHS.map((width, i) => (
  <line key={i} x1="150" x2="150" y1="10.9" y2={i % 5 === 0 ? 22.7 : 18.1} strokeWidth={width / 100 + 0.06} transform={`rotate(${i * 6} 150 150)`} />
));

/** 換掉的那一位輕輕浮出來，沒變的不動；走動時每秒只有一兩位在換。 */
function FocusTime({ value }: { value: string }) {
  return (
    <span className="fcs-time" role="text" aria-label={value}>
      {Array.from(value).map((char, i) => (
        <span key={`${i - value.length}${char}`} className={char === ":" ? "fcs-colon" : "fcs-digit"} aria-hidden="true">{char}</span>
      ))}
    </span>
  );
}

const motionOff = (el: Element) =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches || el.closest('[data-ui-motion="off"]') !== null;

/** 狀態切換後版面位置變了，從原本的位置滑過去（只動 transform，一次性）。 */
function useGlide(ref: RefObject<HTMLElement | null>, state: string) {
  const last = useRef<{ state: string; left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const next = { state, left: el.offsetLeft, top: el.offsetTop };
    const prev = last.current;
    last.current = next;
    if (!prev || prev.state === state) return;
    const x = prev.left - next.left;
    const y = prev.top - next.top;
    if ((!x && !y) || typeof el.animate !== "function" || motionOff(el)) return;
    el.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }], { duration: 420, easing: "cubic-bezier(.3, 0, .1, 1)" });
  });
}

/** 錶盤自己每秒更新，外面整頁不跟著重畫；沒在走的時候連計時都停。 */
function FocusClock({ session, minutes, done, onTick }: { session: FocusSession | null; minutes: number; done: boolean; onTick: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  const going = session !== null && session.endAt !== null;
  useLayoutEffect(() => { setNow(Date.now()); }, [session?.id, session?.endAt]);
  useVisibleInterval(() => { setNow(Date.now()); onTick(); }, 1000, going);

  const paused = session !== null && !going;
  // 做完時順著走完最後一點回到頂端；放棄時走比較近的那邊回去
  const hand = useRef({ turns: 0, ratio: 0, arc: 0 });
  const ratio = session ? elapsedRatio(session, now) : 0;
  if (session) {
    hand.current.ratio = ratio;
    hand.current.arc = ratio;
  } else if (hand.current.ratio > 0) {
    if (hand.current.ratio > 0.5) hand.current.turns += 1;
    hand.current.ratio = 0;
  }
  const shownMs = session ? Math.min(remainingMs(session, now), session.minutes * 60_000) : minutes * 60_000;
  // 指針尖端走到下半圈會落在深色雲海上，那一段跟著提亮
  const lift = Math.min(1, Math.max(0, (-Math.cos(ratio * 2 * Math.PI) - 0.5) * 4));

  const phaseText = !session ? (done ? "完成了" : "準備好了") : paused ? "先停一下" : session.phase === "focus" ? "專注中" : "休息中";

  return (
    <div className="fcs-clock" data-phase={session?.phase ?? "idle"} data-going={going ? "1" : "0"} data-paused={paused ? "1" : "0"} style={{ ["--lift" as string]: `${Math.round(lift * 100)}%` }}>
      <span className="fcs-ring" aria-hidden="true" />
      <svg viewBox="0 0 300 300" className="fcs-dial" aria-hidden="true">
        <defs>
          <linearGradient id="fcs-hand" gradientUnits="userSpaceOnUse" x1="0" y1="10" x2="0" y2="77">
            <stop offset="0" className="fcs-hand-tip" />
            <stop offset="0.72" className="fcs-hand-mid" />
            <stop offset="1" className="fcs-hand-tail" />
          </linearGradient>
          <radialGradient id="fcs-glow">
            <stop offset="0" stopColor="#ffe3bd" stopOpacity="0.4" />
            <stop offset="1" stopColor="#ffe3bd" stopOpacity="0" />
          </radialGradient>
        </defs>
        <g className="fcs-ticks">{TICKS}</g>
        <g className="fcs-arc" strokeDasharray={ARC_C} strokeDashoffset={ARC_C * (1 - (session || !done ? hand.current.arc : 1))} transform="rotate(-90 150 150)">
          <circle className="fcs-arc-glow" cx="150" cy="150" r={ARC_R} />
          <circle className="fcs-arc-line" cx="150" cy="150" r={ARC_R} />
        </g>
      </svg>
      {/* 指針自成一層，走動只轉這一層，錶盤和整頁都不用重畫 */}
      <svg viewBox="0 0 300 300" className="fcs-dial fcs-hand" aria-hidden="true" style={{ transform: `rotate(${((hand.current.turns + ratio) * 360).toFixed(2)}deg)` }}>
        {/* 直線的外框寬度是 0，漸層用 rect 才畫得出來；走動時縮短，橫過來才不會碰到數字 */}
        <rect className="fcs-hand-line" x="148.85" y="10" width="2.3" height="67" rx="1.15" fill="url(#fcs-hand)" />
        <circle cx="150" cy="8.5" r="9" fill="url(#fcs-glow)" />
        <circle className="fcs-hand-dot" cx="150" cy="8.5" r="2.9" />
      </svg>
      {done && !session && <span className="fcs-ripple" aria-hidden="true" />}
      <div className="fcs-face-text">
        <span className="fcs-phase" role="status"><span key={phaseText} className="fcs-swap">{phaseText}</span></span>
        <FocusTime value={formatClock(shownMs)} />
        {session && <span className="fcs-progress fcs-swap">{Math.floor(ratio * 100)}% · {session.minutes} 分鐘</span>}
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
          {char.avatar ? <img src={char.avatar} alt="" /> : firstChar(char.name)}
        </span>
      )}
      {char && <span className="fcs-with-name">{char.name}</span>}
      {line && <p key={line} className="fcs-line fcs-swap">{line}</p>}
    </div>
  );
}

export function FocusApp({ onClose }: { onClose: () => void }) {
  const [chars, setChars] = useState<CharLite[]>([]);
  /** 選單只列看得到的；正在陪的那位照樣查得到（chars） */
  const shown = useVisibleCharacters("focus", chars);
  const [charId, setCharId] = useState("");
  const [minutes, setMinutes] = useState(25);
  const [session, setSession] = useState<FocusSession | null>(null);
  const [history, setHistory] = useState<FocusHistoryEntry[]>([]);
  const [done, setDone] = useState<{ minutes: number; characterId: string; line: string } | null>(null);
  const [week, setWeek] = useState<"open" | "closing" | null>(null);
  // 開始、放棄、做完之後才播換場，進頁面時直接是定稿
  const [live, setLive] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const own = useOwnPage(bodyRef, ".fcs-page", INK_SPOTS);
  const weekRef = useRef<HTMLDivElement>(null);
  const mainBtnRef = useRef<HTMLButtonElement>(null);
  const statsRef = useRef<HTMLButtonElement>(null);

  const refresh = useCallback(() => {
    setSession(loadFocusSession());
    setHistory(loadFocusHistory());
  }, []);

  useEffect(() => {
    const list = loadCharacters().map(c => ({ id: c.id, name: c.name, avatar: c.avatar }));
    setChars(list);
    const active = loadFocusSession();
    const pickable = visibleCharacters("focus", list);
    setCharId(active?.characterId && pickable.some(c => c.id === active.characterId) ? active.characterId : pickDefaultCharacterId(pickable));
    if (active) setMinutes(active.phase === "focus" ? active.minutes : 25);
    refresh();
    window.addEventListener(FOCUS_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(FOCUS_UPDATED_EVENT, refresh);
  }, [refresh]);

  /** 說過「還沒存進去」的那一輪，不每秒說一次 */
  const unsavedRef = useRef("");
  const tick = useCallback(() => {
    const t = Date.now();
    const s = loadFocusSession();
    if (!s || s.endAt === null) return;
    if (t >= s.endAt) {
      let finished: FocusSession | null;
      try {
        finished = completeFocusSession(s.id, s.endAt);
      } catch (err) {
        // 存不進去：這一輪還在，下一秒或下次打開再結算
        console.warn("[focus] history save failed", err);
        if (unsavedRef.current !== s.id) {
          unsavedRef.current = s.id;
          window.dispatchEvent(new CustomEvent("global-notice", { detail: "這輪專注做完了，但還沒存進手機；頁面開著會自動再試" }));
        }
        return;
      }
      refresh();
      setLive(true);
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

  // 暫停著跨過午夜：回到前景或每分鐘看一次，換日了才重畫「今天」
  const [, setDay] = useState(() => localDateString());
  useVisibleInterval(() => setDay(localDateString()), 60_000);

  // 內容往上捲時頂欄補上天空色，標題才不會跟內容疊在一起
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const onScroll = () => setScrolled(el.scrollTop > 4);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => {
    if (week === "open") weekRef.current?.scrollIntoView({ block: "end" });
    if (week !== "closing") return;
    bodyRef.current?.scrollTo({ top: 0 });
    const timer = window.setTimeout(() => setWeek(null), weekRef.current && !motionOff(weekRef.current) ? 200 : 0);
    return () => window.clearTimeout(timer);
  }, [week]);

  const start = (phase: "focus" | "break", mins: number) => {
    if (!charId) return;
    setDone(null);
    setLive(true);
    startFocusSession(charId, mins, phase);
    refresh();
    tick();
  };

  const running = session !== null;
  const paused = running && session.endAt === null;
  const companion = chars.find(c => c.id === (session?.characterId ?? done?.characterId ?? charId));
  const line = session ? (session.lines.half ?? session.lines.start ?? "") : done?.line ?? "";
  const stage = running ? "run" : done ? "done" : "idle";
  useGlide(mainBtnRef, stage);
  useGlide(statsRef, stage);
  const picked = FOCUS_DURATIONS.findIndex(m => m === minutes);
  const summary = summarizeFocus(history);
  const weekMinutes = summary.days.reduce((sum, day) => sum + day.minutes, 0);
  const peak = Math.max(1, ...summary.days.map(d => d.minutes));

  return (
    <PageShell title="專注" onBack={onClose} className={`fcs-page${scrolled ? " is-scrolled" : ""}`} bodyRef={bodyRef}>
      <OwnCSS own={own} scope=".fcs-page" />
      <div className="fcs-sheet">
        <ArtBackdrop src="/art/chat/sky-focus.webp" darkSrc="/art/focus/sky-dark.webp" tone="#9ab6e6" className="fcs-sky" />
        <FocusClock session={session} minutes={minutes} done={done !== null} onTick={tick} />

        <div key={stage} className="fcs-mid" data-running={running ? "1" : "0"} data-live={live ? "" : undefined}>
          {(running || done) && <Companion char={companion} line={line || (done && !running ? "辛苦了。" : "")} />}
          {!running && (
            <>
              <div className="fcs-chips" role="group" aria-label="專注多久">
                {picked >= 0 && <span className="fcs-pill" style={{ transform: `translateX(${picked * 100}%)` }} aria-hidden="true"><i>{minutes} 分鐘</i></span>}
                {FOCUS_DURATIONS.map(m => (
                  <button key={m} type="button" className="fcs-chip" aria-pressed={minutes === m} onClick={() => setMinutes(m)}>
                    <span>{m} 分鐘</span>
                  </button>
                ))}
              </div>
              <p className="fcs-hint">{done ? `這 ${done.minutes} 分鐘算你的，喝口水吧` : `做完休息 ${FOCUS_BREAK_MINUTES} 分鐘`}</p>
              <div className="fcs-pick">
                <UserRound size={22} strokeWidth={1} aria-hidden="true" />
                <label htmlFor="fcs-companion">陪你的人</label>
                {shown.length === 0 && chars.length > 0 ? <span className="fcs-pick-empty"><NoOneHere hidden /></span> : chars.length === 0 ? (
                  <button type="button" className="fcs-pick-empty" onClick={() => goAndComeBack("characters")}>
                    還沒有角色，前往角色<ChevronRight size={15} strokeWidth={1.2} aria-hidden="true" />
                  </button>
                ) : (
                  <>
                    <select id="fcs-companion" value={charId} onChange={e => setCharId(e.target.value)}>
                      {shown.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                    <ChevronDown className="fcs-pick-arrow" size={15} strokeWidth={1.2} aria-hidden="true" />
                  </>
                )}
              </div>
            </>
          )}
        </div>

        <div className="fcs-actions">
          <button
            ref={mainBtnRef}
            type="button"
            className="fcs-btn"
            disabled={!running && !charId}
            onClick={() => {
              if (!running) { start("focus", minutes); return; }
              if (paused) resumeFocusSession(); else pauseFocusSession();
              refresh();
              tick();
            }}
          >
            <span key={running && !paused ? "pause" : running ? "resume" : "start"} className="fcs-btn-in fcs-swap">
              {running && !paused
                ? <><Pause size={14} fill="currentColor" strokeWidth={1} aria-hidden="true" />暫停</>
                : <><Play size={16.5} fill="currentColor" strokeWidth={0} aria-hidden="true" />{running ? "繼續" : "開始"}</>}
            </span>
          </button>
          {running && (
            <button key="quit" type="button" className="fcs-btn fcs-btn-quiet fcs-swap" onClick={() => { setLive(true); if (!giveUpFocusSession()) tick(); refresh(); }}>
              {session.phase === "focus" ? "放棄" : "不休息了"}
            </button>
          )}
          {!running && done && (
            <button key="break" type="button" className="fcs-btn fcs-btn-quiet fcs-swap" disabled={!charId} onClick={() => start("break", FOCUS_BREAK_MINUTES)}>
              <Coffee size={16} strokeWidth={1.2} aria-hidden="true" />休息 {FOCUS_BREAK_MINUTES} 分鐘
            </button>
          )}
        </div>

        <button ref={statsRef} type="button" className="fcs-stats" aria-expanded={week === "open"} aria-label={`今天 ${summary.today} 分鐘，最近 7 天 ${weekMinutes} 分鐘，看每天`} onClick={() => setWeek(w => (w === "open" ? "closing" : "open"))}>
          <span><small>今天</small>{summary.today} 分鐘</span>
          <span><small>最近 7 天<ChevronDown size={10} strokeWidth={1.4} aria-hidden="true" /></small>{weekMinutes} 分鐘</span>
        </button>
        {week && (
          <div className="fcs-week" ref={weekRef} data-closing={week === "closing" ? "" : undefined}>
            {summary.days.map((d, i) => {
              const wd = WEEKDAYS[new Date(`${d.date}T00:00:00`).getDay()];
              return (
                <div key={d.date} className="fcs-day" title={`${d.date}：${d.minutes} 分鐘`}>
                  <span>{d.minutes}</span>
                  <i aria-hidden="true"><b style={{ transform: `scaleY(${d.minutes / peak})`, animationDelay: `${i * 35}ms` }} /></i>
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
