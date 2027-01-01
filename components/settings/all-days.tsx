"use client";

import { useState } from "react";
import { ConfirmDialog } from "@/components/ui/modal";
import { describeAllDays, planAllDays, sayDays, whoList, type Days, type DaysPerson } from "@/lib/all-days";
import { NumberField } from "./number-field";

/**
 * 「全部角色」的天數：平常只寫大家現在是幾天，按「一次改全部」才出現數字格；填好按「套用」才問、才改。
 * single：只有「至少隔幾天」一個數字（min、max 一樣）。
 */
export function AllDays({ name, people, common, limit, single, onApply }: {
  name: string;
  people: readonly DaysPerson[];
  common: Days;
  limit: number;
  single?: boolean;
  onApply: (ids: string[], days: Days) => void;
}) {
  const [draft, setDraft] = useState<Days | null>(null);
  const [asking, setAsking] = useState(false);
  const now = <span className="all-days-now">{describeAllDays(people, common, single)}</span>;
  if (!draft) return (
    <span className="all-days">{now}<button type="button" className="ui-btn ui-btn-small all-days-btn" onClick={() => setDraft({ min: common.min, max: common.max })}>一次改全部</button></span>
  );
  const wrong = draft.min > draft.max;
  const { usual, own } = planAllDays(people, common, draft);
  const nothing = usual.length + own.length === 0, onlyOwn = usual.length === 0;
  const apply = (list: readonly DaysPerson[]) => { setAsking(false); setDraft(null); onApply(list.map(person => person.id), draft); };
  return (
    <span className="all-days">
      {now}
      <button type="button" className="ui-btn ui-btn-small all-days-btn" onClick={() => setDraft(null)}>取消</button>
      <span className="all-days-edit">
        <span className="all-days-hint">會把每個人都改成這個天數，可填 1 到 {limit} 天</span>
        <span className="day-range">
          <span className="day-range-fields">
            {single
              ? <span>至少隔<NumberField integer min={1} max={limit} unit="天" value={draft.min} onCommit={value => setDraft({ min: value, max: value })} />天</span>
              : <>
                <span>最少<NumberField integer min={1} max={limit} unit="天" value={draft.min} onCommit={min => setDraft(before => before && { ...before, min })} />天</span>
                <span>最多<NumberField integer min={1} max={limit} unit="天" value={draft.max} onCommit={max => setDraft(before => before && { ...before, max })} />天</span>
              </>}
          </span>
          {wrong && <span className="day-range-error" role="alert">最少不能比最多大</span>}
        </span>
        <button type="button" className="ui-btn ui-btn-small all-days-btn" disabled={wrong || nothing} onClick={() => setAsking(true)}>套用</button>
      </span>
      {asking && !nothing && (
        <ConfirmDialog
          title={`改成${single ? "" : " "}${sayDays(draft, single)}？`}
          message={onlyOwn
            ? `「${name}」會改到 ${whoList(own)}。`
            : `「${name}」會改到 ${whoList(usual)}。${own.length ? `跟大多數人不一樣的會留著，${whoList(own)}。` : ""}`}
          confirmLabel="套用"
          extraAction={!onlyOwn && own.length > 0 ? { label: "全部的人都改", onClick: () => apply([...usual, ...own]) } : undefined}
          onConfirm={() => apply(onlyOwn ? own : usual)}
          onCancel={() => setAsking(false)}
        />
      )}
    </span>
  );
}
