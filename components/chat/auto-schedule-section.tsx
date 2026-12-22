"use client";

// 他的每一天：自動排日程與作息放在「現實世界 → 角色」頁；聊天資訊只留一列指過去，加上目標、錢包。
// 本體角色與沒綁日曆 API 的角色不顯示自動排日程。
import { useEffect, useState, type CSSProperties } from "react";
import { CalendarDays, ChevronRight, Globe } from "lucide-react";
import { setCharacterDeepLink } from "@/lib/character-deeplink";
import { mascotNavigate } from "@/lib/mascot-events";
import { CharRoutineSection } from "@/components/chat/char-routine-section";
import { CharGoalsSection } from "@/components/chat/char-goals-section";
import { CharWalletSection } from "@/components/chat/char-wallet-section";
import { loadCharacters } from "@/lib/character-storage";
import { isAiSelfCharacter } from "@/lib/real-world/prompt";
import { Toggle } from "@/components/ui/form";
import {
  AUTO_SCHEDULE_UPDATED_EVENT,
  canAutoSchedule,
  findImportedCharacterDayApp,
  isAutoScheduleEnabled,
  setAutoScheduleEnabled,
} from "@/lib/auto-schedule";

export function AutoScheduleSection({ characterId, accent, mode = "chatinfo" }: { characterId: string; accent: string; mode?: "chatinfo" | "realworld" }) {
  const [enabled, setEnabled] = useState<boolean>(() => isAutoScheduleEnabled(characterId));

  useEffect(() => {
    const refresh = () => setEnabled(isAutoScheduleEnabled(characterId));
    refresh();
    window.addEventListener(AUTO_SCHEDULE_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(AUTO_SCHEDULE_UPDATED_EVENT, refresh);
  }, [characterId]);

  const [importedDayApp] = useState<string | null>(() => (mode === "realworld" ? findImportedCharacterDayApp() : null));
  const canAuto = canAutoSchedule(characterId);
  const exists = loadCharacters().some(c => c.id === characterId);
  const canRoutine = !isAiSelfCharacter(characterId) && exists;

  if (mode === "chatinfo") {
    if (!exists) return null;
    return (
      <>
        <div className="px-4 pt-3 pb-2 ts-12 font-medium text-[var(--c-text-title)] opacity-80">他的每一天</div>
        <div className="menu-group">
          <button type="button" className="menu-item w-full text-left char-realworld-link" onClick={() => { setCharacterDeepLink("realworld", characterId); mascotNavigate("realworld"); }}>
            <span className="chat-info-icon" style={{ "--icon-color": accent } as CSSProperties}>
              <Globe size={22} strokeWidth={1.75} />
            </span>
            <div className="menu-label-group">
              <span className="menu-label">他的作息與現實設定</span>
              <span className="menu-desc">作息、自動排日程、所在地與時區</span>
            </div>
            <div className="menu-right"><ChevronRight size={18} className="text-[var(--c-icon)] opacity-60" /></div>
          </button>
        </div>
        {canRoutine && <CharGoalsSection characterId={characterId} accent={accent} />}
        {canRoutine && <CharWalletSection characterId={characterId} accent={accent} />}
      </>
    );
  }

  if (!canAuto && !canRoutine) return null;
  return (
    <>
      {canAuto && <div className="menu-group">
        <div className="menu-item">
          <span className="chat-info-icon" style={{ "--icon-color": accent } as CSSProperties}>
            <CalendarDays size={22} strokeWidth={1.75} />
          </span>
          <div className="menu-label-group">
            <span className="menu-label">自動排他的每一天</span>
            <span className="menu-desc">你開著 App 時，他每天會自己安排當天日程</span>
            {importedDayApp && <span className="menu-desc">你匯入的「{importedDayApp}」和這裡重疊：每天的行程已內建在日曆，舊 App 可以自己移除。</span>}
          </div>
          <div className="menu-right">
            <Toggle checked={enabled} onChange={checked => setAutoScheduleEnabled(characterId, checked)} />
          </div>
        </div>
      </div>}
      {canRoutine && <CharRoutineSection characterId={characterId} accent={accent} />}
    </>
  );
}
