"use client";

// 日曆首頁，那天行程下面的「那天的回憶」：預設收著，打開才讀記憶。
// lib/day-memories 讀得到私下的記憶，只有這個資料夾能匯入（arch.mjs 會擋）；日曆主程式從這裡拿元件。
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Star } from "lucide-react";
import { ContentDialog } from "@/components/ui/modal";
import { formatMonthDay } from "@/lib/calendar-utils";
import { DAY_MEMORY_SOURCES, dayMemoriesOn, loadDayMemories, loadMilestones, setMilestone, type DayMemory } from "@/lib/day-memories";

export type OpenDayMemory = { memory: DayMemory; name: string };

/** 一類先放幾條 */
const PAGE = 20;

export function CalendarDayMemories({ characters, date, showNames, onOpen }: {
  /** 日曆主人是角色就只有他；使用者自己的日曆是日曆裡看得到的每一位 */
  characters: ReadonlyArray<{ id: string; name: string }>;
  date: string;
  showNames: boolean;
  onOpen: (value: OpenDayMemory) => void;
}) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState<DayMemory[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState<Record<string, number>>({});
  // 編號照原樣一個一個傳：串成字串再切開的話，編號裡有分隔字就會讀到別人的
  const idList = characters.map(item => item.id);
  const idKey = JSON.stringify(idList);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ids = useMemo(() => idList, [idKey]);
  const milestones = open ? loadMilestones() : null;

  useEffect(() => {
    if (!open) return;
    let stale = false;
    setAll(null);
    setFailed(false);
    loadDayMemories(ids).then(
      list => { if (!stale) setAll(list); },
      () => { if (!stale) setFailed(true); },
    );
    return () => { stale = true; };
  }, [open, ids]);

  useEffect(() => setShown({}), [date]);

  const groups = useMemo(() => (all ? dayMemoriesOn(all, date) : null), [all, date]);
  const filled = groups ? DAY_MEMORY_SOURCES.filter(source => groups[source.id].length) : [];
  const nameOf = (id: string) => characters.find(item => item.id === id)?.name ?? "";

  return (
    <section className="calendar-agenda calendar-memories" aria-label="那天的回憶">
      <button type="button" className="calendar-memories-toggle" aria-expanded={open} onClick={() => setOpen(value => !value)}>
        <span>那天的回憶</span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      {!open ? null : !groups ? (
        <p className="calendar-memories-note" role="status">{failed ? "回憶讀不出來，收起來再打開一次" : "讀取中…"}</p>
      ) : !filled.length ? (
        <p className="calendar-memories-note">這天沒有回憶</p>
      ) : filled.map(source => {
        const list = groups[source.id], limit = shown[source.id] ?? PAGE;
        return (
          <div key={source.id} className="calendar-memories-group">
            <h4>{source.label}<small>{list.length} 筆</small></h4>
            <ul>
              {list.slice(0, limit).map(memory => (
                <li key={memory.id}>
                  <button type="button" className="calendar-memories-row" onClick={() => onOpen({ memory, name: nameOf(memory.characterId) })}>
                    {showNames ? <small>{nameOf(memory.characterId)}</small> : null}
                    <span>{memory.content}</span>
                    {milestones?.has(memory.id) ? <em><Star size={12} aria-hidden="true" />重要經歷</em> : null}
                  </button>
                </li>
              ))}
            </ul>
            {list.length > limit ? (
              <button type="button" className="calendar-pill-btn" onClick={() => setShown(value => ({ ...value, [source.id]: limit + PAGE }))}>看更多</button>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

export function CalendarDayMemoryDialog({ value: { memory, name }, onClose }: { value: OpenDayMemory; onClose: () => void }) {
  const [milestones, setMilestones] = useState(loadMilestones);
  const marked = milestones.has(memory.id);
  return (
    <ContentDialog
      title="那天的回憶"
      cancelLabel="關閉"
      confirmLabel={marked ? "取消重要經歷" : "標為重要經歷"}
      onCancel={onClose}
      onConfirm={() => setMilestones(setMilestone(memory.id, !marked))}
    >
      <div className="calendar-memory-full">
        <small>{name}・{DAY_MEMORY_SOURCES.find(source => source.id === memory.source)?.label}・{formatMonthDay(memory.date)}</small>
        <p>{memory.content}</p>
      </div>
    </ContentDialog>
  );
}
