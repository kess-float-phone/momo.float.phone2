"use client";

// 私聊聊天資訊 → 自動排他的每一天。本體角色與沒綁日曆 API 的角色不顯示。
import { useEffect, useState, type CSSProperties } from "react";
import { CalendarDays } from "lucide-react";
import { CharRoutineSection } from "@/components/chat/char-routine-section";
import { CharGoalsSection } from "@/components/chat/char-goals-section";
import { CharWalletSection } from "@/components/chat/char-wallet-section";
import { loadCharacters } from "@/lib/character-storage";
import { isAiSelfCharacter } from "@/lib/real-world/prompt";
import { Toggle } from "@/components/ui/form";
import {
  AUTO_SCHEDULE_UPDATED_EVENT,
  canAutoSchedule,
  isAutoScheduleEnabled,
  setAutoScheduleEnabled,
} from "@/lib/auto-schedule";

export function AutoScheduleSection({ characterId, accent }: { characterId: string; accent: string }) {
  const [enabled, setEnabled] = useState<boolean>(() => isAutoScheduleEnabled(characterId));

  useEffect(() => {
    const refresh = () => setEnabled(isAutoScheduleEnabled(characterId));
    refresh();
    window.addEventListener(AUTO_SCHEDULE_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(AUTO_SCHEDULE_UPDATED_EVENT, refresh);
  }, [characterId]);

  const canAuto = canAutoSchedule(characterId);
  const canRoutine = !isAiSelfCharacter(characterId) && loadCharacters().some(c => c.id === characterId);
  if (!canAuto && !canRoutine) return null;

  return (
    <>
      <div className="px-4 pt-3 pb-2 ts-12 font-medium text-[var(--c-text-title)] opacity-80">他的每一天</div>
      {canAuto && <div className="menu-group">
        <div className="menu-item">
          <span className="chat-info-icon" style={{ "--icon-color": accent } as CSSProperties}>
            <CalendarDays size={22} strokeWidth={1.75} />
          </span>
          <div className="menu-label-group">
            <span className="menu-label">自動排他的每一天</span>
            <span className="menu-desc">你開著 App 時，他每天會自己安排當天日程</span>
          </div>
          <div className="menu-right">
            <Toggle checked={enabled} onChange={checked => setAutoScheduleEnabled(characterId, checked)} />
          </div>
        </div>
      </div>}
      {canRoutine && <CharRoutineSection characterId={characterId} accent={accent} />}
      {canRoutine && <CharGoalsSection characterId={characterId} accent={accent} />}
      {canRoutine && <CharWalletSection characterId={characterId} accent={accent} />}
    </>
  );
}
