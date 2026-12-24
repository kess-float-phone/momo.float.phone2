"use client";

// 日曆首頁：線圈桌曆。一次一個月，換月時整張紙從線圈往上掀；下面列接下來的特別安排。
import { useEffect, useMemo, useRef, useState, type ReactNode, type TouchEvent } from "react";
import { CalendarHeart, ChevronLeft, ChevronRight, Flag, Palette, Star } from "lucide-react";
import type { CalendarScheduleItem } from "@/lib/calendar-types";
import type { MenstrualDayState } from "@/lib/menstrual-storage";
import { formatMonthDay, getWeekdayLabel } from "@/lib/calendar-utils";
import { CALENDAR_MONTH_RANGE, clampMonthOffset, daysLabel, isSpecialItem, monthAt, monthDays, monthOffsetOf, upcomingSpecials } from "@/lib/calendar-month";
import { getLunarInfoByIso } from "@/lib/lunar";
import { getTaiwanHoliday } from "@/lib/taiwan-holidays";

const WEEKDAY_CN = ["日", "一", "二", "三", "四", "五", "六"];
const MONTH_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const COIL_COUNT = 11;
/** 比 CSS 的翻頁時間稍長：動畫結束事件沒來時也會收尾 */
const FLIP_FALLBACK_MS = 700;
const SWIPE_MIN_PX = 44;
/** 從螢幕邊緣開始的滑動留給系統返回 */
const EDGE_PX = 24;

function SpecialIcon({ item, size }: { item: CalendarScheduleItem; size: number }) {
  if (item.emoji) return <>{item.emoji}</>;
  return item.kind === "meetup" || item.agreed ? <CalendarHeart size={size} strokeWidth={1.75} /> : <Star size={size} strokeWidth={1.75} />;
}

type SheetProps = {
  offset: number;
  todayIso: string;
  itemsByDate: Map<string, CalendarScheduleItem[]>;
  cycleMap: Map<string, MenstrualDayState> | null;
  onPickDay?: (iso: string) => void;
};

/** 一張月曆紙。沒給 onPickDay 的是正在翻走的那張，只看不能點。 */
function MonthSheet({ offset, todayIso, itemsByDate, cycleMap, onPickDay }: SheetProps) {
  const ref = monthAt(todayIso, offset);
  const days = useMemo(() => monthDays(monthAt(todayIso, offset)).map(day => ({ ...day, lunar: getLunarInfoByIso(day.iso), holiday: getTaiwanHoliday(day.iso) })), [todayIso, offset]);
  const crossYear = ref.year !== Number(todayIso.slice(0, 4));
  return (
    <>
      <div className="calendar-month-title">
        <strong>{MONTH_EN[ref.month]}</strong>
        <small>{ref.year}</small>
      </div>
      <div className="calendar-weekday-head" aria-hidden="true">
        {WEEKDAY_CN.map(w => <span key={w}>{w}</span>)}
      </div>
      <div className="calendar-month-grid">
        {days.map(({ iso, day, weekday, row, lunar, holiday }) => {
          const items = itemsByDate.get(iso) ?? [];
          const specials = items.filter(isSpecialItem);
          const special = specials.find(item => item.kind === "meetup" || item.agreed) ?? specials[0];
          const cycle = cycleMap?.get(iso) ?? null;
          const plain = items.find(item => !isSpecialItem(item));
          return (
            <button
              key={iso}
              type="button"
              className="calendar-month-cell"
              data-date={iso}
              data-today={iso === todayIso ? "true" : undefined}
              data-past={iso < todayIso ? "true" : undefined}
              data-holiday={holiday ? "true" : undefined}
              data-special={special ? "true" : undefined}
              style={{ gridColumnStart: weekday + 1, gridRowStart: row + 1 }}
              tabIndex={onPickDay ? undefined : -1}
              aria-label={`${crossYear ? `${ref.year}年` : ""}${ref.month + 1}月${day}日${holiday ? `，${holiday.name}` : ""}${special ? `，${special.title}` : ""}${items.length ? `，${items.length}個日程` : ""}`}
              onClick={() => onPickDay?.(iso)}
            >
              <span className="calendar-month-face">
                {special ? (
                  <span className="calendar-month-icon" data-color={special.colorKey} aria-hidden="true">
                    <SpecialIcon item={special} size={16} />
                    {specials.length > 1 ? <i className="calendar-month-more" /> : null}
                  </span>
                ) : null}
                <span className="calendar-month-num">{day}</span>
              </span>
              {holiday ? (
                <span className="calendar-month-holiday">{holiday.name}</span>
              ) : (
                <span className={`calendar-month-lunar${lunar?.isFirstDay ? " is-first" : ""}`}>{lunar?.cellLabel ?? ""}</span>
              )}
              <span className="calendar-month-dots" aria-hidden="true">
                {cycle ? <i className="calendar-cycle-dot" data-type={cycle.type} /> : null}
                {plain ? <i className="calendar-event-dot" /> : null}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}

export function CalendarMonthPage({
  todayIso,
  initialDate,
  itemsByDate,
  cycleMap,
  ownerStrip,
  nextCard,
  onPickDay,
  onClose,
  onOpenTheme,
}: {
  todayIso: string;
  /** 從某一天回來時停在那個月 */
  initialDate: string;
  itemsByDate: Map<string, CalendarScheduleItem[]>;
  cycleMap: Map<string, MenstrualDayState> | null;
  ownerStrip: ReactNode;
  /** 最近一條日程（含自動排的） */
  nextCard: ReactNode;
  onPickDay: (iso: string) => void;
  onClose: () => void;
  onOpenTheme: () => void;
}) {
  const [offset, setOffset] = useState(() => monthOffsetOf(todayIso, initialDate));
  // 正在翻的那張：往後翻時是舊的一張掀走，往前翻時是上個月那張蓋回來
  const [flip, setFlip] = useState<{ from: number; dir: 1 | -1; id: number } | null>(null);
  const flipId = useRef(0);
  const touch = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!flip) return;
    const timer = window.setTimeout(() => setFlip(current => (current?.id === flip.id ? null : current)), FLIP_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [flip]);

  // 連點時直接從目前要去的那個月再翻，前一次動畫作廢
  const goTo = (target: number) => {
    const next = clampMonthOffset(target);
    if (next === offset) return;
    flipId.current += 1;
    setFlip({ from: offset, dir: next > offset ? 1 : -1, id: flipId.current });
    setOffset(next);
  };

  const onTouchStart = (event: TouchEvent) => {
    const point = event.touches[0];
    touch.current = event.touches.length === 1 && point.clientX > EDGE_PX ? { x: point.clientX, y: point.clientY } : null;
  };
  const onTouchEnd = (event: TouchEvent) => {
    const start = touch.current;
    touch.current = null;
    if (!start) return;
    const dx = event.changedTouches[0].clientX - start.x;
    const dy = event.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    goTo(offset + (dx < 0 ? 1 : -1));
  };

  const ref = monthAt(todayIso, offset);
  const summary = useMemo(() => {
    const prefix = monthDays(monthAt(todayIso, offset))[0].iso.slice(0, 7);
    let special = 0;
    let plain = 0;
    for (const [date, items] of itemsByDate) {
      if (!date.startsWith(prefix)) continue;
      for (const item of items) isSpecialItem(item) ? special++ : plain++;
    }
    return { special, plain };
  }, [itemsByDate, todayIso, offset]);
  const now = new Date();
  const upcoming = upcomingSpecials(itemsByDate, todayIso, now.getHours() * 60 + now.getMinutes());
  const sheet = { todayIso, itemsByDate, cycleMap };

  return (
    <div className="calendar-page calendar-page-month">
      <div className="calendar-month-header">
        <div className="calendar-apple-topbar">
          <button type="button" className="calendar-pill-btn calendar-back-btn" onClick={onClose} aria-label="返回桌面">
            <ChevronLeft size={19} />
            {ref.year}年
          </button>
          <span className="calendar-topbar-space" />
          <button type="button" className="calendar-icon-btn" onClick={onOpenTheme} aria-label="主題與自定義">
            <Palette size={17} />
          </button>
        </div>
        {ownerStrip}
      </div>

      <div className="calendar-month-scroll hide-scrollbar">
        <div className="calendar-month-summary" aria-live="polite">
          <span className="calendar-month-summary-main">
            {summary.special > 0 ? (
              <>
                {ref.month + 1}月有
                <b key={`${offset}-${summary.special}`} className="calendar-month-count">{summary.special}</b>
                個特別安排
              </>
            ) : (
              <b key={offset} className="calendar-month-count is-text">{ref.month + 1}月還沒有特別安排</b>
            )}
          </span>
          <small>{summary.plain > 0 ? `另有 ${summary.plain} 條日常日程` : "這個月還沒有日常日程"}</small>
        </div>

        <div className="calendar-desk" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} onTouchCancel={() => { touch.current = null; }}>
          <span className="calendar-paper-under" aria-hidden="true" />
          <span className="calendar-paper-under is-second" aria-hidden="true" />
          <div className="calendar-paper">
            <MonthSheet {...sheet} offset={flip?.dir === -1 ? flip.from : offset} onPickDay={flip ? undefined : onPickDay} />
          </div>
          {flip ? (
            <div
              key={flip.id}
              className="calendar-paper calendar-paper-flip"
              data-dir={flip.dir === 1 ? "next" : "prev"}
              aria-hidden="true"
              onAnimationEnd={event => { if (event.target === event.currentTarget) setFlip(current => (current?.id === flip.id ? null : current)); }}
            >
              <MonthSheet {...sheet} offset={flip.dir === 1 ? flip.from : offset} />
            </div>
          ) : null}
          <button type="button" className="calendar-month-arrow is-prev" onClick={() => goTo(offset - 1)} disabled={offset <= -CALENDAR_MONTH_RANGE} aria-label="上個月">
            <ChevronLeft size={20} />
          </button>
          <button type="button" className="calendar-month-arrow is-next" onClick={() => goTo(offset + 1)} disabled={offset >= CALENDAR_MONTH_RANGE} aria-label="下個月">
            <ChevronRight size={20} />
          </button>
          <span className="calendar-coils" aria-hidden="true">
            {Array.from({ length: COIL_COUNT }, (_, i) => <i key={i} />)}
          </span>
        </div>

        <section className="calendar-upcoming">
          <h3>接下來</h3>
          {nextCard}
          {upcoming.length === 0 ? (
            <p className="calendar-upcoming-empty">還沒有約好的事</p>
          ) : (
            <ul>
              {upcoming.map(entry => (
                <li key={entry.kind === "item" ? entry.item.id : `holiday-${entry.date}`}>
                  <button type="button" className="calendar-upcoming-row" onClick={() => onPickDay(entry.date)}>
                    <span className="calendar-month-icon" data-color={entry.kind === "item" ? entry.item.colorKey : undefined} aria-hidden="true">
                      {entry.kind === "item" ? <SpecialIcon item={entry.item} size={18} /> : <Flag size={17} strokeWidth={1.75} />}
                    </span>
                    <span className="calendar-upcoming-text">
                      <b>{entry.kind === "item" ? entry.item.title : entry.name}</b>
                      <small>{formatMonthDay(entry.date)} {getWeekdayLabel(entry.date)} · {daysLabel(entry.days)}</small>
                    </span>
                    <span className="calendar-upcoming-side">{entry.kind === "item" ? entry.item.startTime : "節日"}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="calendar-bottom-fade" aria-hidden="true" />
      <div className="calendar-float-bar">
        {/* 不在本月就翻回本月；已經在本月就打開今天 */}
        <button type="button" className="calendar-pill-btn" onClick={() => (offset === 0 ? onPickDay(todayIso) : goTo(0))}>
          今天
        </button>
      </div>
    </div>
  );
}
