"use client";

// 私聊聊天資訊 → 主動約你出門的頻率。本體角色與沒綁私聊 API 的角色不顯示。
import { useEffect, useState, type CSSProperties } from "react";
import { MapPin } from "lucide-react";
import {
  FLOAT_INVITES_UPDATED_EVENT,
  INVITE_INTERVAL_OPTIONS,
  canInvite,
  getInviteInterval,
  setInviteInterval,
} from "@/lib/float-invites";

export function FloatInviteSection({ characterId, accent }: { characterId: string; accent: string }) {
  const [days, setDays] = useState<number>(() => getInviteInterval(characterId));

  useEffect(() => {
    const refresh = () => setDays(getInviteInterval(characterId));
    refresh();
    window.addEventListener(FLOAT_INVITES_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(FLOAT_INVITES_UPDATED_EVENT, refresh);
  }, [characterId]);

  if (!canInvite(characterId)) return null;

  return (
    <>
      <div className="px-4 pt-3 pb-2 ts-12 font-medium text-[var(--c-text-title)] opacity-80">約你出門</div>
      <div className="menu-group">
        <div className="menu-item menu-item-stacked">
          <span className="chat-info-icon" style={{ "--icon-color": accent } as CSSProperties}>
            <MapPin size={22} strokeWidth={1.75} />
          </span>
          <div className="menu-label-group">
            <span className="menu-label">他偶爾會約你出門</span>
            <span className="menu-desc">最多隔幾天一次，白天才會開口</span>
          </div>
          <div className="menu-right float-invite-intervals">
            {INVITE_INTERVAL_OPTIONS.map(d => (
              <button
                key={d}
                type="button"
                className={`ui-btn ${days === d ? "ui-btn-primary" : "ui-btn-ghost"}`}
                aria-pressed={days === d}
                onClick={() => setInviteInterval(characterId, d)}
              >
                {d === 0 ? "關閉" : `${d} 天`}
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
