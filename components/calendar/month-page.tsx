"use client";

// 日曆首頁：線圈桌曆。一次一個月，換月時整張紙從線圈往上掀；點日期，下面就列那天的完整行程。
import { ErrorText } from "@/components/ui/error-text";
import { BackIcon } from "@/components/ui/back-icon";
import { useEffect, useMemo, useRef, useState, type ReactNode, type Ref, type TouchEvent } from "react";
import { CalendarHeart, ChevronDown, ChevronLeft, ChevronRight, Columns2, MapPin, Palette, Pencil, Star } from "lucide-react";
import type { CalendarScheduleItem } from "@/lib/calendar-types";
import type { MenstrualDayState } from "@/lib/menstrual-storage";
import { EventIcon } from "./event-icon";
import { getWeekdayLabel, parseIsoDate } from "@/lib/calendar-utils";
import { agendaStateOf, CALENDAR_MONTH_RANGE, clampMonthOffset, dayForMonth, monthAt, monthDays, monthOffsetOf, monthRowCount } from "@/lib/calendar-month";
import { noteStep } from "@/lib/last-stop";
import { getLunarInfoByIso } from "@/lib/lunar";
import { getTaiwanHoliday, holidayNameLines } from "@/lib/taiwan-holidays";

const WEEKDAY_CN = ["日", "一", "二", "三", "四", "五", "六"];
const MONTH_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const COIL_COUNT = 11;
/** 比 CSS 的翻頁時間稍長：動畫結束事件沒來時也會收尾 */
const FLIP_FALLBACK_MS = 700;
const SWIPE_MIN_PX = 44;
/** 從螢幕邊緣開始的滑動留給系統返回 */
const EDGE_PX = 24;

function SpecialIcon({ item, size }: { item: CalendarScheduleItem; size: number }) {
  if (item.emoji) return <EventIcon emoji={item.emoji} size={size} />;
  return item.kind === "meetup" || item.agreed ? <CalendarHeart size={size} strokeWidth={1.75} /> : <Star size={size} strokeWidth={1.75} />;
}

type SheetProps = {
  offset: number;
  todayIso: string;
  itemsByDate: Map<string, CalendarScheduleItem[]>;
  cycleMap: Map<string, MenstrualDayState> | null;
  /** 真的跟使用者約好的、手動加的：格子放圖示；其他只有小點 */
  isPromise: (item: CalendarScheduleItem) => boolean;
  selectedIso: string;
  onPickDay?: (iso: string) => void;
};

/** 關掉動態（Float 的動態開關、省電）：直接換月，不掛飛走的那張。手機系統的減少動態是淡出，寫在 calendar.css */
const calmMotion = () => Boolean(document.querySelector('.phone-shell[data-ui-motion="off"]'));

/** 一張月曆紙。沒給 onPickDay 的是正在翻的那張：只有畫面上看得到的字和點，沒有按鈕和操作。 */
function MonthSheet({ offset, todayIso, itemsByDate, cycleMap, isPromise, selectedIso, onPickDay }: SheetProps) {
  const ref = monthAt(todayIso, offset);
  const days = useMemo(() => monthDays(monthAt(todayIso, offset)).map(day => ({ ...day, lunar: getLunarInfoByIso(day.iso), holiday: getTaiwanHoliday(day.iso) })), [todayIso, offset]);
  const Cell = onPickDay ? "button" : "div";
  const crossYear = ref.year !== Number(todayIso.slice(0, 4));
  return (
    <>
      <div className="calendar-month-title">
        <strong>{ref.year} 年 {ref.month + 1} 月</strong>
        <small>{MONTH_EN[ref.month]}</small>
      </div>
      <div className="calendar-weekday-head" aria-hidden="true">
        {WEEKDAY_CN.map(w => <span key={w}>{w}</span>)}
      </div>
      <div className="calendar-month-grid">
        {days.map(({ iso, day, weekday, row, lunar, holiday }) => {
          const items = itemsByDate.get(iso) ?? [];
          const specials = items.filter(item => !item.cancelled && isPromise(item));
          const special = specials.find(item => item.kind === "meetup" || item.agreed) ?? specials[0];
          const cycle = cycleMap?.get(iso) ?? null;
          const plain = items.find(item => item.cancelled || !isPromise(item));
          const holidayLines = holiday ? holidayNameLines(holiday.name) : [];
          return (
            <Cell
              key={iso}
              {...(onPickDay ? {
                type: "button",
                "aria-pressed": iso === selectedIso,
                "aria-label": `${crossYear ? `${ref.year}年` : ""}${ref.month + 1}月${day}日${holiday ? `，${holiday.name}` : ""}${special ? `，${special.title}` : ""}${items.length ? `，${items.length}個行程` : ""}`,
                onClick: () => onPickDay(iso),
              } : null)}
              className="calendar-month-cell"
              data-date={iso}
              data-selected={iso === selectedIso ? "true" : undefined}
              data-today={iso === todayIso ? "true" : undefined}
              data-past={iso < todayIso ? "true" : undefined}
              data-holiday={holiday ? "true" : undefined}
              data-special={special ? "true" : undefined}
              style={{ gridColumnStart: weekday + 1, gridRowStart: row + 1 }}
            >
              <span className="calendar-month-face">
                {special ? (
                  <span className="calendar-month-icon" data-color={special.colorKey} aria-hidden="true">
                    <SpecialIcon item={special} size={10} />
                    {specials.length > 1 ? <i className="calendar-month-more" /> : null}
                  </span>
                ) : null}
                <span className="calendar-month-num">{day}</span>
              </span>
              {holiday ? (
                <span className="calendar-month-holiday" data-lines={holidayLines.length > 1 ? "2" : undefined}>
                  {holidayLines.length > 1 ? holidayLines.map(line => <span key={line}>{line}</span>) : holiday.name}
                </span>
              ) : (
                <span className={`calendar-month-lunar${lunar?.isFirstDay ? " is-first" : ""}`}>{lunar?.cellLabel ?? ""}</span>
              )}
              <span className="calendar-month-dots" aria-hidden="true">
                {cycle ? <i className="calendar-cycle-dot" data-type={cycle.type} /> : null}
                {plain ? <i className="calendar-event-dot" /> : null}
              </span>
            </Cell>
          );
        })}
      </div>
    </>
  );
}

const AVAILABILITY_TEXT: Record<string, string> = { free: "空閒", busy: "忙碌", dnd: "繁忙" };

/** 選中那天的完整行程；點一條展開細節，再從細節進編輯。 */
function DayAgenda({ items, now, isPromise, onEditItem, highlight, highlightRef }: {
  highlight: CalendarScheduleItem;
  highlightRef: Ref<HTMLButtonElement>;
  items: CalendarScheduleItem[];
  now: { date: string; minute: number };
  isPromise: (item: CalendarScheduleItem) => boolean;
  onEditItem: (item: CalendarScheduleItem) => void;
}) {
  const [openId, setOpenId] = useState("");
  return (
    <ul className="calendar-agenda-list">
      {items.map(item => {
        const state = item.cancelled ? "past" : agendaStateOf(item, now);
        const open = openId === item.id;
        return (
          <li key={item.id} className="calendar-agenda-item" data-state={state} data-kind={isPromise(item) && item.kind === "meetup" ? "meetup" : undefined}>
            <button type="button" ref={item === highlight ? highlightRef : undefined} className="calendar-agenda-row" aria-expanded={open} onClick={() => setOpenId(open ? "" : item.id)}>
              <span className="calendar-agenda-time">{item.startTime}<small>{item.endTime}</small></span>
              <span className="calendar-agenda-emoji" data-color={item.colorKey} aria-hidden="true">{item.emoji ? <EventIcon emoji={item.emoji} size={18} /> : <i className="calendar-event-dot" />}</span>
              <span className="calendar-agenda-text">
                <b>{item.title}</b>
                {item.location ? <small>{item.location}</small> : null}
              </span>
              <span className="calendar-agenda-now">{item.cancelled ? "已取消" : state === "now" ? "現在" : state === "past" ? "已結束" : "待開始"}</span>
              <ChevronDown size={16} className="calendar-agenda-chevron" aria-hidden="true" />
            </button>
            {open ? (
              <div className="calendar-agenda-detail">
                <span>{item.startTime}–{item.endTime}{item.availability ? `・${AVAILABILITY_TEXT[item.availability]}` : ""}{item.source === "generated" ? "" : "・手動新增"}</span>
                {item.location ? <span><MapPin size={12} aria-hidden="true" /> {item.location}</span> : null}
                {item.detail ? <p>{item.detail}</p> : null}
                <button type="button" className="calendar-mini-btn" data-variant="ghost" onClick={() => onEditItem(item)}><Pencil size={12} /> 編輯</button>
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function CalendarMonthPage({
  todayIso,
  selectedIso,
  ownerName,
  itemsByDate,
  cycleMap,
  cyclePanel,
  dayMemories,
  ownerStrip,
  ownerNow,
  isPromise,
  emptyAction,
  scheduleFailure,
  onSelectDay,
  onOpenTimeline,
  onEditItem,
  onClose,
  onOpenTheme,
}: {
  todayIso: string;
  selectedIso: string;
  ownerName: string;
  itemsByDate: Map<string, CalendarScheduleItem[]>;
  cycleMap: Map<string, MenstrualDayState> | null;
  /** 經期打卡行（僅使用者檢視） */
  cyclePanel: ReactNode;
  /** 那天行程下面的回憶 */
  dayMemories: ReactNode;
  ownerStrip: ReactNode;
  /** 日曆主人那邊現在的日期與分鐘（角色有自己的時區） */
  ownerNow: () => { date: string; minute: number };
  isPromise: (item: CalendarScheduleItem) => boolean;
  /** 那天沒行程時放的按鈕；沒給就只寫沒排 */
  emptyAction: { label: string; run: () => void } | null;
  /** 上次沒排成：原因留在這天，可以再排一次 */
  scheduleFailure?: { text: string; retry: () => void } | null;
  onSelectDay: (iso: string) => void;
  onOpenTimeline: () => void;
  onEditItem: (item: CalendarScheduleItem) => void;
  onClose: () => void;
  onOpenTheme: () => void;
}) {
  const [offset, setOffset] = useState(() => monthOffsetOf(todayIso, selectedIso));
  // 正在翻的那張：往後翻時是舊的一張掀走，往前翻時是上個月那張蓋回來。同時最多一張
  const [flip, setFlip] = useState<{ from: number; dir: 1 | -1; id: number } | null>(null);
  const flipId = useRef(0);
  const touch = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!flip) return;
    const timer = window.setTimeout(() => setFlip(current => (current?.id === flip.id ? null : current)), FLIP_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [flip]);

  const [now, setNow] = useState(ownerNow);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(ownerNow()), 60_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 連點時直接從目前要去的那個月再翻，前一次動畫作廢
  const goTo = (target: number) => {
    const next = clampMonthOffset(target);
    if (next === offset) return;
    flipId.current += 1;
    setFlip(calmMotion() ? null : { from: offset, dir: next > offset ? 1 : -1, id: flipId.current });
    noteStep(next > offset ? "換到後面的月份" : "換到前面的月份");
    setOffset(next);
    onSelectDay(dayForMonth(todayIso, next));
  };

  // 往前翻的動畫還沒蓋好時，底下還是舊月份的格子：點到的換成要去的那個月同一格
  const pickUnderFlip = (iso: string) => {
    if (!flip) return;
    const cell = monthDays(monthAt(todayIso, flip.from)).find(day => day.iso === iso);
    const target = monthDays(monthAt(todayIso, offset)).find(day => day.row === cell?.row && day.weekday === cell?.weekday);
    if (target) onSelectDay(target.iso);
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
  const sheet = { todayIso, itemsByDate, cycleMap, isPromise, selectedIso };
  const date = parseIsoDate(selectedIso);
  const holiday = getTaiwanHoliday(selectedIso);
  const dayItems = itemsByDate.get(selectedIso) ?? [];
  const highlightRef = useRef<HTMLButtonElement>(null);
  // 與下方清單使用同一個時區與起訖判斷，重疊行程分別計數。
  const live = dayItems.filter(item => !item.cancelled);
  const elapsed = live.filter(item => agendaStateOf(item, now) === "past").length;
  const highlight = live.find(item => agendaStateOf(item, now) === "now")
    ?? live.find(item => agendaStateOf(item, now) === "later")
    ?? live[live.length - 1] ?? dayItems[dayItems.length - 1];
  const status = highlight && agendaStateOf(highlight, now);

  return (
    <div className="calendar-page calendar-page-month">
      <div className="calendar-month-header">
        <div className="calendar-apple-topbar">
          <button type="button" className="calendar-pill-btn calendar-back-btn" onClick={onClose} aria-label="返回桌面">
            <BackIcon />
          </button>
          <h1 className="calendar-topbar-space">日曆</h1>
          <div className="calendar-topbar-actions">
            {/* 不在本月就翻回本月；在本月就選回今天 */}
            <button type="button" className="calendar-pill-btn" onClick={() => (offset === 0 ? onSelectDay(todayIso) : goTo(0))}>
              今天
            </button>
            <button type="button" className="calendar-icon-btn" onClick={onOpenTheme} aria-label="主題與自訂">
              <Palette size={21} strokeWidth={1.2} />
            </button>
          </div>
        </div>
        {ownerStrip}
      </div>

      <div className="calendar-month-scroll hide-scrollbar">
        {/* 沒行程的日子整條收起來，下面的卡已經有日期和「這天還沒排」 */}
        <div className="calendar-day-fold" data-open={highlight ? "" : undefined} inert={!highlight}>
        <section className="calendar-day-brief" aria-label="行程概覽">
          <h2>
            <span>{date.getMonth() + 1}月</span>
            <strong>{date.getDate()}</strong>
            <span>{getWeekdayLabel(selectedIso)}</span>
          </h2>
          <div className="calendar-day-summary">
            {highlight ? (
              <>
                <p aria-label={`${live.length} 筆行程，已結束 ${elapsed} 筆`}>{elapsed}/{live.length}</p>
                <div className="calendar-day-progress" aria-hidden="true">
                  <span style={{ width: `${live.length ? elapsed / live.length * 100 : 0}%` }} />
                </div>
              </>
            ) : null}
            {highlight ? (
              <button
                type="button"
                className="calendar-day-jump"
                title={highlight.title}
                onClick={() => {
                  highlightRef.current?.scrollIntoView({ block: "center" });
                  highlightRef.current?.focus({ preventScroll: true });
                }}
              >
                <b>{highlight.cancelled ? "已取消" : status === "now" ? "進行中" : status === "later" ? "下一個" : "已結束"}</b>
                <span>{highlight.startTime}–{highlight.endTime}</span>
                <strong>{highlight.title}</strong>
                <ChevronDown size={16} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </section>
        </div>

        <div
          className="calendar-desk"
          data-turning={flip ? "" : undefined}
          style={{ ["--month-rows" as string]: monthRowCount(ref) }}
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
          onTouchCancel={() => { touch.current = null; }}
        >
          <div className="calendar-paper">
            <MonthSheet {...sheet} offset={flip?.dir === -1 ? flip.from : offset} onPickDay={flip?.dir === -1 ? pickUnderFlip : onSelectDay} />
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

        <section className="calendar-agenda" aria-label={`${ownerName}的行程`}>
          <div className="calendar-agenda-head">
            <h3>
              {selectedIso === todayIso ? <em>今天</em> : null}
              {date.getMonth() + 1}月{date.getDate()}日 {getWeekdayLabel(selectedIso)}
              {holiday ? <span className="calendar-agenda-holiday">{holiday.name}</span> : null}
              <small>{ownerName}{dayItems.length ? `・${dayItems.length} 筆` : ""}</small>
            </h3>
            <button type="button" className="calendar-agenda-timeline" onClick={onOpenTimeline}>
              <Columns2 size={15} aria-hidden="true" /> 時間軸
            </button>
          </div>
          {cyclePanel}
          {scheduleFailure ? (
            <div className="calendar-agenda-empty" role="status">
              <p><ErrorText text={scheduleFailure.text} comeBack /></p>
              <button type="button" className="calendar-pill-btn" onClick={scheduleFailure.retry}>再排一次</button>
            </div>
          ) : null}
          {dayItems.length > 0 ? (
            <DayAgenda key={selectedIso} highlight={highlight} highlightRef={highlightRef} items={dayItems} now={now} isPromise={isPromise} onEditItem={onEditItem} />
          ) : scheduleFailure ? null : (
            <div className="calendar-agenda-empty">
              <p>這天還沒排</p>
              {emptyAction ? <button type="button" className="calendar-pill-btn" onClick={emptyAction.run}>{emptyAction.label}</button> : null}
            </div>
          )}
        </section>
        {dayMemories}
      </div>

      <div className="calendar-bottom-fade" aria-hidden="true" />
    </div>
  );
}
