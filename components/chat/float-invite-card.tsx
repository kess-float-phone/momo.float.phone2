"use client";

// 角色主動約你的卡片：掛在邀約訊息下方，狀態讀自 float_invites_v1。
import { useEffect, useState } from "react";
import {
  FLOAT_INVITES_UPDATED_EVENT,
  acceptFloatInvite,
  declineFloatInvite,
  getLiveFloatInvite,
  type LiveFloatInvite,
} from "@/lib/float-invites";
import { CALENDAR_UPDATED_EVENT } from "@/lib/calendar-storage";

export function FloatInviteCard({ inviteId }: { inviteId: string }) {
  const [invite, setInvite] = useState<LiveFloatInvite | undefined>(() => getLiveFloatInvite(inviteId));

  useEffect(() => {
    const refresh = () => setInvite(getLiveFloatInvite(inviteId));
    refresh();
    window.addEventListener(FLOAT_INVITES_UPDATED_EVENT, refresh);
    window.addEventListener(CALENDAR_UPDATED_EVENT, refresh);
    return () => {
      window.removeEventListener(FLOAT_INVITES_UPDATED_EVENT, refresh);
      window.removeEventListener(CALENDAR_UPDATED_EVENT, refresh);
    };
  }, [inviteId]);

  if (!invite) return null;
  return (
    <section className="float-invite-card" data-status={invite.status}>
      <div className="float-invite-where">{invite.online ? "💻" : "📍"} {invite.place}</div>
      <div className="float-invite-when">
        {invite.his ? "你那邊 " : ""}{invite.date} {invite.time}
        {invite.his && <div>{invite.his.name}那邊 {invite.his.date} {invite.his.time}</div>}
      </div>
      {invite.status === "pending" ? (
        <div className="float-invite-actions">
          <button type="button" className="float-invite-decline" onClick={() => declineFloatInvite(invite.id)}>改天</button>
          <button type="button" className="float-invite-accept" onClick={() => acceptFloatInvite(invite.id)}>答應</button>
        </div>
      ) : (
        <div className="float-invite-result">{invite.cancelled ? "已經取消" : invite.status === "accepted" ? "約好了" : "這次先不去"}</div>
      )}
    </section>
  );
}
