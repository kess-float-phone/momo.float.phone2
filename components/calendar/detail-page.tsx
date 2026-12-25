"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Columns2, Settings2 } from "lucide-react";
import type { CalendarScheduleItem } from "@/lib/calendar-types";
import type { MenstrualDayState } from "@/lib/menstrual-storage";
import { eventTitleLines, CALENDAR_HOUR_HEIGHT, layoutDayEvents } from "@/lib/calendar-layout";
import { CALENDAR_MEETUP_LABEL, formatIsoDate, parseIsoDate } from "@/lib/calendar-utils";
import { getLunarInfoByIso } from "@/lib/lunar";
import { getTaiwanHoliday } from "@/lib/taiwan-holidays";

const WEEKDAY_CN = ["日", "一", "二", "三", "四", "五", "六"];
const WEEK_LABEL = ["週日", "週一", "週二", "週三", "週四", "週五", "週六"];
const HOUR_H = CALENDAR_HOUR_HEIGHT;
const DAY_MS = 86400000;
const STRIP_RADIUS = 8;   // 周條 ±8 周
const DAY_RADIUS = 21;    // 時間軸 ±21 天（7 天/頁時也夠滑三頁，且整週對齊）

const addDaysIso = (iso: string, n: number) => formatIsoDate(new Date(parseIsoDate(iso).getTime() + n * DAY_MS));
const sundayStartOf = (iso: string) => {
  const d = parseIsoDate(iso);
  return addDaysIso(iso, -d.getDay());
};

export function CalendarDetailPage({
  initialDate,
  todayIso,
  itemsByDate,
  cycleMap,
  cyclePanel,
  daysPerPage,
  onOpenDaysPicker,
  onOpenCycleSettings,
  onBack,
  onSelectedChange,
  onEditItem,
  onAdd,
  isPromise,
}: {
  initialDate: string;
  todayIso: string;
  itemsByDate: Map<string, CalendarScheduleItem[]>;
  cycleMap: Map<string, MenstrualDayState> | null;
  /** 經期打卡行（僅使用者檢視傳入），渲染在周條下方 */
  cyclePanel: ReactNode;
  /** 時間軸一頁顯示的天數（1/2/3/5/7） */
  daysPerPage: number;
  /** 開啟“每頁天數”選擇彈窗 */
  onOpenDaysPicker: () => void;
  /** 週期設定入口（僅使用者檢視傳入），渲染在右上角 */
  onOpenCycleSettings: (() => void) | null;
  onBack: () => void;
  onSelectedChange: (iso: string) => void;
  onAdd: (iso: string) => void;
  onEditItem: (item: CalendarScheduleItem) => void;
  /** 真的跟使用者約好的才標「見面約定」 */
  isPromise: (item: CalendarScheduleItem) => boolean;
}) {
  const [center, setCenter] = useState(initialDate);
  const [selectedIso, setSelectedIso] = useState(initialDate);
  const selectedRef = useRef(initialDate);

  const stripRef = useRef<HTMLDivElement>(null);
  const tlHRef = useRef<HTMLDivElement>(null);
  const tlHeadRef = useRef<HTMLDivElement>(null);
  const tlVRef = useRef<HTMLDivElement>(null);
  const suppressRef = useRef(false);
  /** 上次對齊時的寬度 */
  const alignedWidthRef = useRef(0);
  const reducedMotion = useMemo(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    [],
  );

  const weeks = useMemo(() => {
    const base = sundayStartOf(center);
    return Array.from({ length: STRIP_RADIUS * 2 + 1 }, (_, i) => addDaysIso(base, (i - STRIP_RADIUS) * 7));
  }, [center]);

  const days = useMemo(
    () => Array.from({ length: DAY_RADIUS * 2 + 1 }, (_, i) => addDaysIso(center, i - DAY_RADIUS)),
    [center],
  );
  const daysRef = useRef(days);
  daysRef.current = days;
  const dppRef = useRef(daysPerPage);
  dppRef.current = daysPerPage;

  // ── 選中高亮（黑/紅圓 + 雙日灰膠囊），命令式定位 ──
  const paintSelection = (animate: boolean, prevIso?: string) => {
    const strip = stripRef.current;
    if (!strip) return;
    strip.querySelectorAll<HTMLElement>(".calendar-strip-bubble").forEach(b => { b.style.display = "none"; });
    strip.querySelectorAll(".calendar-strip-cell.is-selected").forEach(c => c.classList.remove("is-selected"));
    const sel = selectedRef.current;
    const panel = strip.querySelector<HTMLElement>(`[data-week="${sundayStartOf(sel)}"]`);
    if (!panel) return;
    const cell = panel.querySelector<HTMLElement>(`[data-date="${sel}"]`);
    if (!cell) return;
    cell.classList.add("is-selected");
    const bubble = panel.querySelector<HTMLElement>(".calendar-strip-bubble");
    if (!bubble) return;
    const x = cell.offsetLeft + cell.offsetWidth / 2 - 24;
    bubble.style.display = "block";
    bubble.classList.toggle("is-today", sel === todayIso);
    const samePanelPrev = prevIso && sundayStartOf(prevIso) === sundayStartOf(sel);
    if (animate && samePanelPrev && !reducedMotion) {
      const prevCell = panel.querySelector<HTMLElement>(`[data-date="${prevIso}"]`);
      const x0 = prevCell ? prevCell.offsetLeft + prevCell.offsetWidth / 2 - 24 : x;
      bubble.style.transform = `translateX(${x}px)`;
      bubble.animate(
        [
          { transform: `translateX(${x0}px) scale(1)` },
          { transform: `translateX(${(x0 + x) / 2}px) scale(0.55)` },
          { transform: `translateX(${x}px) scale(1)` },
        ],
        { duration: 230, easing: "cubic-bezier(0.3, 0.7, 0.35, 1)" },
      );
    } else if (animate && !reducedMotion) {
      bubble.style.transform = `translateX(${x}px)`;
      bubble.animate(
        [
          { transform: `translateX(${x}px) scale(0.4)`, opacity: 0.4 },
          { transform: `translateX(${x}px) scale(1)`, opacity: 1 },
        ],
        { duration: 180, easing: "ease-out" },
      );
    } else {
      bubble.style.transform = `translateX(${x}px)`;
    }
  };

  const updateRangePill = (fIdx: number) => {
    const strip = stripRef.current;
    if (!strip) return;
    strip.querySelectorAll<HTMLElement>(".calendar-strip-range").forEach(p => { p.style.display = "none"; });
    const list = daysRef.current;
    const base = Math.max(0, Math.min(list.length - 1, Math.floor(fIdx)));
    const frac = fIdx - Math.floor(fIdx);
    const d0 = list[base];
    if (!d0) return;
    const panel = strip.querySelector<HTMLElement>(`[data-week="${sundayStartOf(d0)}"]`);
    if (!panel) return;
    const pill = panel.querySelector<HTMLElement>(".calendar-strip-range");
    if (!pill) return;
    // 面板左右各留一段內距：以第一格的位置和寬度為準，才跟日期對齊
    const firstCell = panel.querySelector<HTMLElement>(".calendar-strip-cell");
    if (!firstCell) return;
    const cellW = firstCell.offsetWidth;
    pill.style.display = "block";
    pill.style.width = `${cellW * dppRef.current}px`;
    pill.style.transform = `translateX(${firstCell.offsetLeft + (parseIsoDate(d0).getDay() + frac) * cellW}px)`;
  };

  const snapStripTo = (iso: string, smooth: boolean) => {
    const strip = stripRef.current;
    if (!strip) return;
    const panel = strip.querySelector<HTMLElement>(`[data-week="${sundayStartOf(iso)}"]`);
    if (!panel) return;
    strip.scrollTo({ left: panel.offsetLeft - strip.offsetLeft, behavior: smooth ? "smooth" : "auto" });
  };

  const snapTimelineTo = (iso: string, smooth: boolean) => {
    const tl = tlHRef.current;
    if (!tl) return;
    const idx = daysRef.current.indexOf(iso);
    if (idx < 0) return;
    suppressRef.current = true;
    tl.scrollTo({ left: idx * (tl.clientWidth / dppRef.current), behavior: smooth ? "smooth" : "auto" });
    window.setTimeout(() => { suppressRef.current = false; }, smooth ? 420 : 60);
  };

  const applySelection = (iso: string, opts?: { fromStrip?: boolean; fromTimeline?: boolean }) => {
    const prev = selectedRef.current;
    if (iso === prev) return;
    if (!daysRef.current.includes(iso)) {
      selectedRef.current = iso;
      setSelectedIso(iso);
      onSelectedChange(iso);
      setCenter(iso);
      return;
    }
    selectedRef.current = iso;
    setSelectedIso(iso);
    onSelectedChange(iso);
    paintSelection(true, prev);
    if (opts?.fromStrip) snapTimelineTo(iso, true);
    if (!opts?.fromTimeline) snapStripTo(iso, true);
  };

  // 停在選中那天：直接改捲動位置，之後才輪到瀏覽器發 scroll，那時算出來的就是同一天
  const alignToSelected = () => {
    const tl = tlHRef.current;
    const sel = selectedRef.current;
    const idx = daysRef.current.indexOf(sel);
    if (!tl || idx < 0) return;
    // 一頁好幾天時，太靠近範圍尾端捲不到最左邊，會被當成選了別天：以選中那天為中心重建範圍
    if (idx > daysRef.current.length - dppRef.current && sel !== center) {
      setCenter(sel);
      return;
    }
    alignedWidthRef.current = tl.clientWidth;
    tl.scrollLeft = idx * (tl.clientWidth / dppRef.current);
    if (tlHeadRef.current) tlHeadRef.current.scrollLeft = tl.scrollLeft;
    snapStripTo(sel, false);
    paintSelection(false);
    updateRangePill(idx);
  };

  // 日期範圍、每頁天數變化後：畫面顯示前就對齊，不等下一幀（等的時候 scroll 會先把選中的日期改掉）
  useLayoutEffect(() => {
    alignToSelected();
    // 預設視角從 08:00 開始，往上滾動可檢視更早時間
    if (tlVRef.current && tlVRef.current.scrollTop === 0) tlVRef.current.scrollTop = 8 * HOUR_H;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [center, daysPerPage]);

  // 轉向、視窗寬度改變也停在同一天
  const alignRef = useRef(alignToSelected);
  alignRef.current = alignToSelected;
  useEffect(() => {
    const tl = tlHRef.current;
    if (!tl) return;
    let width = tl.clientWidth;
    const observer = new ResizeObserver(() => {
      if (tl.clientWidth === width) return;
      width = tl.clientWidth;
      alignRef.current();
    });
    observer.observe(tl);
    return () => observer.disconnect();
  }, []);

  // 時間軸橫向滾動：灰膠囊逐幀跟隨；索引變化立即聯動選中
  const handleTimelineScroll = () => {
    const tl = tlHRef.current;
    if (!tl) return;
    if (tlHeadRef.current) tlHeadRef.current.scrollLeft = tl.scrollLeft;
    const colW = tl.clientWidth / dppRef.current;
    if (colW <= 0) return;
    if (tl.clientWidth !== alignedWidthRef.current) return;
    const fIdx = tl.scrollLeft / colW;
    updateRangePill(fIdx);
    if (suppressRef.current) return;
    const idx = Math.round(fIdx);
    const iso = daysRef.current[Math.max(0, Math.min(daysRef.current.length - 1, idx))];
    if (iso && iso !== selectedRef.current) {
      const prev = selectedRef.current;
      selectedRef.current = iso;
      setSelectedIso(iso);
      onSelectedChange(iso);
      paintSelection(true, prev);
      snapStripTo(iso, true);
    }
  };

  // 當前時間紅線（每分鐘重新整理）
  const [nowMinutes, setNowMinutes] = useState(() => {
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  });
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = new Date();
      setNowMinutes(now.getHours() * 60 + now.getMinutes());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const nowTop = (nowMinutes / 60) * HOUR_H;
  const nowLabel = `${String(Math.floor(nowMinutes / 60)).padStart(2, "0")}:${String(nowMinutes % 60).padStart(2, "0")}`;

  const gotoToday = () => {
    if (!daysRef.current.includes(todayIso)) {
      selectedRef.current = todayIso;
      setSelectedIso(todayIso);
      onSelectedChange(todayIso);
      setCenter(todayIso);
      return;
    }
    if (selectedRef.current === todayIso) {
      // 已經選著今天、只是把日期列或時間軸滑走了：也要捲回來
      snapStripTo(todayIso, true);
      snapTimelineTo(todayIso, true);
      return;
    }
    applySelection(todayIso, { fromStrip: true });
  };

  const selectedDate = parseIsoDate(selectedIso);
  const backLabel = `${selectedDate.getMonth() + 1}月`;

  return (
    <div className="calendar-page calendar-page-detail">
      <div className="calendar-apple-topbar">
        <button type="button" className="calendar-pill-btn calendar-back-btn" onClick={onBack}>
          <span aria-hidden="true">‹</span> {backLabel}
        </button>
        <span className="calendar-topbar-space" />
        <button type="button" className="calendar-icon-btn" onClick={onOpenDaysPicker} aria-label="每頁天數">
          <Columns2 size={17} />
        </button>
        {onOpenCycleSettings ? (
          <button type="button" className="calendar-icon-btn" onClick={onOpenCycleSettings} aria-label="週期設定">
            <Settings2 size={17} />
          </button>
        ) : null}
      </div>

      <div className="calendar-weekday-head calendar-strip-head" aria-hidden="true">
        {WEEKDAY_CN.map(w => (
          <span key={w}>{w}</span>
        ))}
      </div>

      <div className="calendar-week-strip hide-scrollbar" ref={stripRef}>
        {weeks.map(weekStart => (
          <div key={weekStart} className="calendar-strip-panel" data-week={weekStart}>
            <i className="calendar-strip-range" style={{ display: "none" }} aria-hidden="true" />
            <i className="calendar-strip-bubble" style={{ display: "none" }} aria-hidden="true" />
            {Array.from({ length: 7 }, (_, i) => {
              const iso = addDaysIso(weekStart, i);
              const d = parseIsoDate(iso);
              const lunar = getLunarInfoByIso(iso);
              const cycle = cycleMap?.get(iso) ?? null;
              const holiday = getTaiwanHoliday(iso);
              return (
                <button
                  key={iso}
                  type="button"
                  className="calendar-strip-cell"
                  data-date={iso}
                  data-today={iso === todayIso ? "true" : undefined}
                  data-holiday={holiday ? "true" : undefined}
                  onClick={() => applySelection(iso, { fromStrip: true })}
                  aria-label={`${d.getMonth() + 1}月${d.getDate()}日${holiday ? `，${holiday.name}` : ""}`}
                >
                  <span className="calendar-strip-num">{d.getDate()}</span>
                  {holiday ? (
                    <span className="calendar-strip-holiday">{holiday.name}</span>
                  ) : (
                    <span className="calendar-strip-lunar">{lunar?.cellLabel ?? ""}</span>
                  )}
                  {cycle ? <i className="calendar-cycle-dot calendar-strip-cycle" data-type={cycle.type} aria-hidden="true" /> : null}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      {(() => {
        const holiday = getTaiwanHoliday(selectedIso);
        if (!holiday) return null;
        const detail = holiday.name === holiday.periodName
          ? holiday.periodLabel
          : `${holiday.periodName} · ${holiday.periodLabel}`;
        return (
          <div className="calendar-holiday-banner" role="status">
            <b>{holiday.name}</b>
            <span>{detail}</span>
          </div>
        );
      })()}

      {cyclePanel}
      {!itemsByDate.get(selectedIso)?.length && (
        <div className="calendar-empty-day">
          這天還沒有行程
          <button className="calendar-pill-btn" type="button" onClick={() => onAdd(selectedIso)}>新增行程</button>
        </div>
      )}

      {/* 列頭版頭：固定在時間軸上方，橫向隨時間軸同步滾動 */}
      <div className="calendar-tl-headrow">
        <div className="calendar-tl-headrow-gutter" aria-hidden="true" />
        <div
          className="calendar-tl-headrow-days hide-scrollbar"
          ref={tlHeadRef}
          style={{ "--tl-day-w": `${100 / daysPerPage}%` } as CSSProperties}
        >
          {days.map(iso => {
            const d = parseIsoDate(iso);
            const lunar = getLunarInfoByIso(iso);
            return (
              <div key={iso} className="calendar-tl-day-head" data-today={iso === todayIso ? "true" : undefined}>
                {daysPerPage >= 5 ? (
                  <>
                    <b>{d.getDate()}日</b>
                    <span>{WEEK_LABEL[d.getDay()]}</span>
                  </>
                ) : (
                  <>
                    <b>{d.getMonth() + 1}月{d.getDate()}日 – {WEEK_LABEL[d.getDay()]}</b>
                    <span>{lunar ? `${lunar.monthLabel}${lunar.isFirstDay ? "" : lunar.dayLabel}` : ""}</span>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="calendar-tl-vscroll hide-scrollbar" ref={tlVRef}>
        <div className="calendar-tl-row" style={{ "--cal-hour-h": `${HOUR_H}px` } as CSSProperties}>
          <div className="calendar-tl-gutter" aria-hidden="true">
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h}>{String(h).padStart(2, "0")}:00</span>
            ))}
            <i className="calendar-now-badge" style={{ top: `${nowTop}px` }}>{nowLabel}</i>
          </div>
          <div
            className="calendar-tl-hscroll hide-scrollbar"
            ref={tlHRef}
            onScroll={handleTimelineScroll}
            style={{ "--tl-day-w": `${100 / daysPerPage}%` } as CSSProperties}
          >
            {days.map(iso => {
              const positioned = layoutDayEvents(itemsByDate.get(iso) ?? []);
              return (
                <div key={iso} className="calendar-tl-day" data-today={iso === todayIso ? "true" : undefined}>
                  <div className="calendar-tl-body">
                    {iso === todayIso ? (
                      <i className="calendar-now-line" style={{ top: `${nowTop}px` }} aria-hidden="true" />
                    ) : null}
                    {positioned.map(pos => (
                      <button
                        key={pos.item.id}
                        type="button"
                        className="calendar-tl-event"
                        data-color={pos.item.colorKey}
                        data-kind={isPromise(pos.item) ? pos.item.kind : undefined}
                        data-compact={pos.compact ? "true" : undefined}
                        data-narrow={daysPerPage >= 5 ? "true" : undefined}
                        style={{
                          ["--title-lines" as string]: eventTitleLines(pos.height),
                          top: `${pos.top}px`,
                          height: `${pos.height}px`,
                          left: `calc(${pos.left}% + ${daysPerPage >= 5 ? 1 : 3}px)`,
                          width: `calc(${pos.width}% - ${daysPerPage >= 5 ? 2 : 6}px)`,
                        }}
                        onClick={() => onEditItem(pos.item)}
                        aria-label={`${pos.item.startTime} ${pos.item.title}`}
                      >
                        <b>{pos.item.emoji && daysPerPage < 5 ? `${pos.item.emoji} ` : ""}{pos.item.title}</b>
                        <span>
                          {pos.item.startTime}–{pos.item.endTime}
                          {pos.item.location ? ` · ${pos.item.location}` : ""}
                          {pos.item.kind === "meetup" && isPromise(pos.item) ? ` · ${CALENDAR_MEETUP_LABEL}` : ""}
                          {pos.item.source === "generated" ? " · AI" : ""}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="calendar-float-bar">
        <button type="button" className="calendar-pill-btn" onClick={gotoToday}>
          今天
        </button>
      </div>
    </div>
  );
}
