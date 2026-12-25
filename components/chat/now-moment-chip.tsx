"use client";

// 私聊標頭的「此刻」：點開是一個小面板——他此刻在做什麼、狀態、心情、今天的日程（點一項看細節）。
// 只讀快取，點開才請求，不寫進聊天或記憶。本體角色只看心情。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CalendarDays, Clock } from "lucide-react";
import { canShowNow, formatStateValues, getLatestStateValues, getNowMoment, isNowMoodOnly, type NowResult } from "@/lib/now-moment";
import { getMoodState, moodBaselineLabel } from "@/lib/mood-tracker";
import { getPresence, sleptForLabel, type Presence } from "@/lib/char-presence";
import { REPLY_HOLD_EVENT } from "@/lib/reply-hold";
import { CALENDAR_UPDATED_EVENT } from "@/lib/calendar-storage";
import { CHAR_ROUTINE_UPDATED_EVENT, itemAvailability } from "@/lib/char-routine";
import { CHARACTERS_UPDATED_EVENT } from "@/lib/character-storage";
import { useVisibleInterval } from "@/lib/use-visible-timer";
import { nextPaint } from "@/lib/next-paint";
import type { CalendarScheduleItem } from "@/lib/calendar-types";

export const OPEN_NOW_PANEL_EVENT = "float-open-now-panel";

const AVAILABILITY_TEXT: Record<string, string> = { free: "空閒", rest: "休息", busy: "忙碌", dnd: "繁忙", sleep: "睡覺" };

/** 這些變了就重算：延後回覆標記、日程、作息、角色（時區） */
const PRESENCE_EVENTS = [REPLY_HOLD_EVENT, CALENDAR_UPDATED_EVENT, CHAR_ROUTINE_UPDATED_EVENT, CHARACTERS_UPDATED_EVENT];

/** 頂部狀態與面板共用：掛載時算一次，之後每分鐘、上面那些變動、refreshKey 變了（他剛回完話）時再算。 */
export function usePresence(characterId: string, enabled = true, refreshKey?: unknown): Presence | null {
  const [presence, setPresence] = useState<Presence | null>(null);
  const refresh = useCallback(() => setPresence(enabled ? getPresence(characterId) : null), [characterId, enabled]);
  useEffect(() => {
    // 要讀日程，累積一年有好幾 MB：先讓聊天室畫出來再算
    let alive = true;
    void nextPaint().then(() => { if (alive) refresh(); });
    for (const name of PRESENCE_EVENTS) window.addEventListener(name, refresh);
    return () => {
      alive = false;
      for (const name of PRESENCE_EVENTS) window.removeEventListener(name, refresh);
    };
  }, [refresh, refreshKey]);
  useVisibleInterval(refresh, 60_000, enabled);
  return presence;
}

function itemAvailabilityText(item: CalendarScheduleItem): string {
  const av = itemAvailability(item);
  return av === "free" && !item.availability ? "" : AVAILABILITY_TEXT[av];
}

export function NowMomentChip({ characterId, characterName }: { characterId: string; characterName: string }) {
  const visible = useMemo(() => canShowNow(characterId), [characterId]);
  const moodOnly = useMemo(() => isNowMoodOnly(characterId), [characterId]);
  const [open, setOpen] = useState(false);
  const chipRef = useRef<HTMLButtonElement>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<NowResult | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const presence = usePresence(characterId, open && !moodOnly);
  // 內心獨白卡片上的狀態值（同一份），心情評估開著時附上心情基調
  const stateText = useMemo(() => {
    if (!open) return "";
    const values = formatStateValues(getLatestStateValues(characterId), "・");
    const mood = getMoodState(characterId);
    const base = mood.enabled && mood.updatedAt ? `心情基調 ${moodBaselineLabel(mood.baseline)}` : "";
    return [values, base].filter(Boolean).join("・");
  }, [open, characterId, result]);

  const load = async (force: boolean) => {
    setLoading(true);
    const next = await getNowMoment(characterId, force);
    setResult(next);
    setLoading(false);
  };

  useEffect(() => {
    if (!open) return;
    setResult(null);
    setExpanded(null);
    void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, characterId]);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const id = (e as CustomEvent<{ characterId?: string }>).detail?.characterId;
      if (!id || id === characterId) setOpen(true);
    };
    window.addEventListener(OPEN_NOW_PANEL_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_NOW_PANEL_EVENT, onOpen);
  }, [characterId]);

  if (!visible) return null;

  const openCalendar = () => {
    setOpen(false);
    window.dispatchEvent(new CustomEvent("mascot-navigate", { detail: { app: "calendar" } }));
  };

  const slept = presence?.status === "sleep" ? sleptForLabel(presence.sleepSinceMs) : "";

  // 按鈕在標題列裡，標題列的層級比輸入列低：面板掛到聊天室最外層，遮罩才蓋得住整頁
  const host = open ? chipRef.current?.closest<HTMLElement>(".chat-room-wrapper") : null;
  const panel = open && (
        <div className="modal-overlay" data-ui="modal" role="dialog" aria-modal="true" aria-label="他此刻在做什麼" onClick={() => setOpen(false)}>
          <div className="modal-dialog chat-now-dialog" data-ui="modal-dialog" onClick={e => e.stopPropagation()}>
            <h3 className="modal-title">{moodOnly ? `${characterName}現在的心情` : `${characterName}此刻`}</h3>
            {!moodOnly && (
              <p className="chat-now-line">
                {loading && !result ? "看一眼…" : result?.line || "看不清楚，晚點再看看"}
              </p>
            )}
            {!moodOnly && result?.timeLabel && <p className="chat-now-time">他那邊 {result.timeLabel}</p>}

            <div className="chat-now-panel">
              {presence && (
                <div className="chat-now-row">
                  <span className="chat-now-key">狀態</span>
                  <span className="chat-now-status" data-status={presence.status}>
                    <i className="chat-now-dot" aria-hidden="true" />
                    {presence.label}
                    {slept ? `・${slept}` : presence.doing && presence.status !== "online" ? `・${presence.doing}` : ""}
                  </span>
                </div>
              )}
              {presence?.place && (
                <div className="chat-now-row">
                  <span className="chat-now-key">在哪</span>
                  <span className="chat-now-val">{presence.place}</span>
                </div>
              )}
              <div className="chat-now-row">
                <span className="chat-now-key">心情</span>
                <span className="chat-now-val">{loading && !result ? "…" : result?.mood || "看不出來"}</span>
              </div>
              {stateText && (
                <div className="chat-now-row chat-now-state">
                  <span className="chat-now-key">狀態值</span>
                  <span className="chat-now-val">{stateText}</span>
                </div>
              )}

              {!moodOnly && presence && (
                <div className="chat-now-schedule">
                  <div className="chat-now-schedule-head">今天的日程</div>
                  {presence.items.length === 0 ? (
                    <p className="chat-now-empty">今天還沒有日程</p>
                  ) : (
                    <ul className="chat-now-timeline">
                      {presence.items.map(item => {
                        const current = item.id === presence.currentId;
                        const isOpen = expanded === item.id;
                        const av = itemAvailabilityText(item);
                        return (
                          <li key={item.id} className="chat-now-item" aria-current={current ? "true" : undefined}>
                            <button type="button" className="chat-now-item-btn" aria-expanded={isOpen} onClick={() => setExpanded(isOpen ? null : item.id)}>
                              <span className="chat-now-item-time">{item.startTime}</span>
                              <span className="chat-now-item-title">{item.emoji ? `${item.emoji} ` : ""}{item.title}</span>
                              {current && <span className="chat-now-item-tag">現在</span>}
                              {item.id === presence.previousId && <span className="chat-now-item-tag is-near">剛結束</span>}
                              {item.id === presence.nextId && <span className="chat-now-item-tag is-near">接下來</span>}
                            </button>
                            {isOpen && (
                              <div className="chat-now-item-detail">
                                <span>{item.startTime}–{item.endTime}{av ? `・${av}` : ""}</span>
                                {item.location?.trim() && <span>地點：{item.location}</span>}
                                {item.detail?.trim() && <span>{item.detail}</span>}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  <button type="button" className="chat-now-calendar-btn" onClick={openCalendar}>
                    <CalendarDays size={16} strokeWidth={1.75} />
                    查看完整日曆
                  </button>
                </div>
              )}
            </div>

            <div className="chat-listen-actions">
              <button type="button" className="chat-listen-btn" disabled={loading} onClick={() => void load(true)}>
                {loading ? "看看中…" : "重新看看"}
              </button>
              <button type="button" className="chat-listen-btn" onClick={() => setOpen(false)}>關上</button>
            </div>
          </div>
        </div>
  );

  return (
    <>
      <button ref={chipRef} type="button" className="page-back-btn chat-now-chip" onClick={() => setOpen(true)} aria-label="他此刻在做什麼" title="他此刻在做什麼">
        <Clock size={20} strokeWidth={1.5} />
      </button>
      {panel && (host ? createPortal(panel, host) : panel)}
    </>
  );
}
