"use client";

import { BackIcon } from "@/components/ui/back-icon";
import { useState } from "react";
import { Check, Trash2 } from "lucide-react";
import { Input } from "../ui/form";
import { CalendarDialog } from "./calendar-dialog";
import { EventIcon } from "./event-icon";
import type { CalendarColorKey } from "@/lib/calendar-types";
import { CALENDAR_COLOR_KEYS, CALENDAR_MEETUP_LABEL } from "@/lib/calendar-utils";

export type CalendarEventDraft = {
  id?: string;
  /** 打開時在看誰的日曆：存檔要存回那一位 */
  ownerKey?: string;
  date: string;
  /** 結束日期（含當天）；留空視為單天。跨多天時儲存會按天生成行程 */
  endDate?: string;
  startTime: string;
  endTime: string;
  location: string;
  title: string;
  emoji: string;
  colorKey?: CalendarColorKey;
  /** 見面約定 */
  kind?: "meetup";
};

const EMOJI_PRESETS = [
  "📌", "💼", "📚", "💻", "🏃", "🏋️", "🍽️", "☕", "🎬",
  "🎮", "🎵", "🛒", "🛍️", "✈️", "🏥", "📞", "💤", "❤️",
  "🎂", "🎨", "🧹", "🐾",
];

const COLOR_LABELS: Record<CalendarColorKey, string> = {
  blue: "藍",
  green: "綠",
  amber: "橙",
  rose: "粉",
  violet: "紫",
  teal: "青",
  slate: "灰",
  lilac: "丁香",
};

/** 跟打開時比有沒有改過；空白和沒填算一樣，改回原樣也算沒改 */
export function isCalendarDraftChanged(opened: CalendarEventDraft, draft: CalendarEventDraft): boolean {
  const keys = new Set([...Object.keys(opened), ...Object.keys(draft)]) as Set<keyof CalendarEventDraft>;
  return [...keys].some(key => (opened[key] || "") !== (draft[key] || ""));
}

export function CalendarEventEditModal({
  draft,
  mine = false,
  onChange,
  onSave,
  onDelete,
  onClose,
}: {
  draft: CalendarEventDraft;
  /** 記在自己的日曆：角色看不到 */
  mine?: boolean;
  onChange: (next: CalendarEventDraft) => void;
  onSave: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [opened] = useState(draft);
  return (
    <CalendarDialog label={draft.id ? "編輯行程" : "新增行程"} className="calendar-edit-modal" dataUi="calendar-edit-modal" onClose={onClose} keepOnOutsideTap={isCalendarDraftChanged(opened, draft)}>
        <div className="modal-header" data-ui="modal-header">
          <button onClick={onClose} className="modal-header-btn modal-header-btn-muted" aria-label="返回">
            <BackIcon />
          </button>
          <span className="modal-header-title">{draft.id ? "編輯行程" : "新增行程"}</span>
          <button onClick={onSave} className="modal-header-btn modal-header-btn-action" aria-label="儲存">
            <Check size={18} />
          </button>
        </div>

        <div className="modal-body hide-scrollbar flex flex-col gap-3 pb-10" data-ui="modal-body">
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label className="menu-desc ml-1">開始日期</label>
              <Input
                type="date"
                value={draft.date}
                onChange={e => {
                  const nextDate = e.target.value;
                  const currentEnd = draft.endDate || draft.date;
                  // 單天的整筆移過去；好幾天的留著結束日期，除非開始已經比它晚
                  onChange({ ...draft, date: nextDate, endDate: currentEnd !== draft.date && currentEnd > nextDate ? currentEnd : nextDate });
                }}
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="menu-desc ml-1">結束日期</label>
              <Input
                type="date"
                value={draft.endDate || draft.date}
                min={draft.date}
                onChange={e => onChange({ ...draft, endDate: e.target.value })}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label className="menu-desc ml-1">開始時間</label>
              <Input
                type="time"
                value={draft.startTime}
                onChange={e => onChange({ ...draft, startTime: e.target.value })}
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="menu-desc ml-1">結束時間</label>
              <Input
                type="time"
                value={draft.endTime}
                onChange={e => onChange({ ...draft, endTime: e.target.value })}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <label className="menu-desc ml-1">事項</label>
            <Input
              value={draft.title}
              onChange={e => onChange({ ...draft, title: e.target.value })}
              placeholder="例如：部門週會"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label className="menu-desc ml-1">類別</label>
            <div className="calendar-color-picker">
              <button
                type="button"
                className="calendar-color-swatch calendar-color-swatch-auto"
                data-active={draft.kind !== "meetup" ? "true" : undefined}
                aria-pressed={draft.kind !== "meetup"}
                onClick={() => onChange({ ...draft, kind: undefined })}
              >
                一般
              </button>
              <button
                type="button"
                className="calendar-color-swatch calendar-color-swatch-auto"
                data-active={draft.kind === "meetup" ? "true" : undefined}
                aria-pressed={draft.kind === "meetup"}
                onClick={() => onChange({ ...draft, kind: "meetup" })}
              >
                {CALENDAR_MEETUP_LABEL}
              </button>
            </div>
            {mine && draft.kind === "meetup" && <p className="menu-desc ml-1" role="note">他平常看不到。要讓他知道，記在他的日曆。</p>}
          </div>

          <div className="flex flex-col gap-1">
            <label className="menu-desc ml-1">地點</label>
            <Input
              value={draft.location}
              onChange={e => onChange({ ...draft, location: e.target.value })}
              placeholder="例如：公司會議室 / 家裡 / 商場"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label className="menu-desc ml-1">圖示（點選，再點一次取消）</label>
            <div className="calendar-emoji-row" role="radiogroup" aria-label="圖示">
              {draft.emoji && !EMOJI_PRESETS.includes(draft.emoji) ? (
                <button
                  type="button"
                  role="radio"
                  className="calendar-emoji-preset"
                  data-active="true"
                  aria-checked
                  onClick={() => onChange({ ...draft, emoji: "" })}
                  aria-label={`取消 ${draft.emoji}`}
                >
                  <EventIcon emoji={draft.emoji} size={19} />
                </button>
              ) : null}
              {EMOJI_PRESETS.map(emoji => (
                <button
                  key={emoji}
                  type="button"
                  role="radio"
                  className="calendar-emoji-preset"
                  data-active={draft.emoji === emoji ? "true" : undefined}
                  aria-checked={draft.emoji === emoji}
                  onClick={() => onChange({ ...draft, emoji: draft.emoji === emoji ? "" : emoji })}
                  aria-label={`使用 ${emoji}`}
                >
                  <EventIcon emoji={emoji} size={19} />
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <label className="menu-desc ml-1">顏色</label>
            <div className="calendar-color-picker">
              <button
                type="button"
                className="calendar-color-swatch calendar-color-swatch-auto"
                data-active={!draft.colorKey ? "true" : undefined}
                aria-pressed={!draft.colorKey}
                onClick={() => onChange({ ...draft, colorKey: undefined })}
              >
                自動
              </button>
              {CALENDAR_COLOR_KEYS.map(key => (
                <button
                  key={key}
                  type="button"
                  className="calendar-color-swatch"
                  data-color={key}
                  data-active={draft.colorKey === key ? "true" : undefined}
                  aria-pressed={draft.colorKey === key}
                  onClick={() => onChange({ ...draft, colorKey: key })}
                  aria-label={`顏色：${COLOR_LABELS[key]}`}
                  title={COLOR_LABELS[key]}
                />
              ))}
            </div>
          </div>

          {draft.id ? (
            <button type="button" className="ui-btn ui-btn-outline calendar-delete-btn" onClick={onDelete}>
              <Trash2 size={16} />
              刪除該事項
            </button>
          ) : null}
        </div>
    </CalendarDialog>
  );
}
