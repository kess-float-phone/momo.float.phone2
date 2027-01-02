"use client";

// 日曆首頁，那天行程下面的「那天的回憶」：預設收著，打開才讀記憶。
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Star } from "lucide-react";
import { DAY_MEMORY_SOURCES, dayMemoriesOn, loadDayMemories, type DayMemory } from "@/lib/day-memories";

/** 一類先放幾條 */
const PAGE = 20;

export function CalendarDayMemories({ characters, date, showNames, milestones, onOpen }: {
  /** 日曆主人是角色就只有他；使用者自己的日曆是日曆裡看得到的每一位 */
  characters: ReadonlyArray<{ id: string; name: string }>;
  date: string;
  showNames: boolean;
  milestones: ReadonlySet<string>;
  onOpen: (memory: DayMemory, name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState<DayMemory[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState<Record<string, number>>({});
  const ids = characters.map(item => item.id).join("\n");

  useEffect(() => {
    if (!open) return;
    let stale = false;
    setAll(null);
    setFailed(false);
    loadDayMemories(ids ? ids.split("\n") : []).then(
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
                  <button type="button" className="calendar-memories-row" onClick={() => onOpen(memory, nameOf(memory.characterId))}>
                    {showNames ? <small>{nameOf(memory.characterId)}</small> : null}
                    <span>{memory.content}</span>
                    {milestones.has(memory.id) ? <em><Star size={12} aria-hidden="true" />重要經歷</em> : null}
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
