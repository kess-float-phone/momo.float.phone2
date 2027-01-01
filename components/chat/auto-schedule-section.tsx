"use client";

// 他的每一天：自動排日程與作息放在「現實世界 → 角色」頁；聊天資訊只留一列指過去，加上目標、錢包。
// 本體角色與沒綁日曆 API 的角色不顯示自動排日程。
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { CalendarDays, ChevronRight, Globe } from "lucide-react";
import { setCharacterDeepLink } from "@/lib/character-deeplink";
import { mascotNavigate } from "@/lib/mascot-events";
import { CharRoutineSection } from "@/components/chat/char-routine-section";
import { CharGoalsSection } from "@/components/chat/char-goals-section";
import { CharWalletSection } from "@/components/chat/char-wallet-section";
import { loadCharacters } from "@/lib/character-storage";
import { isAiSelfCharacter } from "@/lib/real-world/prompt";
import { isReturningToChatInfo, rememberChatInfo, takeChatInfoScroll } from "@/lib/chat-info-return";
import {
  AUTO_SCHEDULE_UPDATED_EVENT,
  canAutoSchedule,
  findImportedCharacterDayApp,
  isAutoScheduleEnabled,
  setAutoScheduleEnabled,
} from "@/lib/auto-schedule";
import { SettingRow } from "@/components/ui/setting-row";

export function AutoScheduleSection({ characterId, sessionId, accent, mode = "chatinfo" }: { characterId: string; /** 聊天資訊頁帶進來，從現實世界返回時回到這裡 */ sessionId?: string; accent: string; mode?: "chatinfo" | "realworld" }) {
  const [enabled, setEnabled] = useState<boolean>(() => isAutoScheduleEnabled(characterId));
  const linkRef = useRef<HTMLButtonElement>(null);
  // 從現實世界返回：捲回剛才那一列
  useLayoutEffect(() => {
    if (!sessionId || !isReturningToChatInfo(sessionId)) return;
    const top = takeChatInfoScroll();
    const page = linkRef.current?.closest(".page-body");
    if (page && top !== null) page.scrollTop = top;
  }, [sessionId]);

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
      <div className="menu-group">
        <p className="menu-group-title">他的每一天</p>
        <div className="menu-group-part">
          <button type="button" className="menu-item w-full text-left char-realworld-link" ref={linkRef} onClick={event => {
            if (sessionId) rememberChatInfo(sessionId, event.currentTarget.closest(".page-body")?.scrollTop ?? 0);
            setCharacterDeepLink("realworld", characterId);
            mascotNavigate("realworld");
          }}>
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
      </div>
    );
  }

  if (!canAuto && !canRoutine) return null;
  return (
    <>
      {canAuto && <div className="menu-group">
        <SettingRow icon={<span className="chat-info-icon" style={{ "--icon-color": accent } as CSSProperties}>
            <CalendarDays size={22} strokeWidth={1.75} />
          </span>} label="自動排他的每一天" desc="你開著 App 時，他自己排好這一週，每位約每週用一次 API。跟日曆裡的「每週自動生成」是兩個開關" note={<>{importedDayApp && <span className="menu-desc">你匯入的「{importedDayApp}」和這裡重疊：每天的行程已內建在日曆，舊 App 可以自己移除。</span>}</>} checked={enabled} onChange={checked => setAutoScheduleEnabled(characterId, checked)} />
      </div>}
      {canRoutine && <CharRoutineSection characterId={characterId} accent={accent} />}
    </>
  );
}
