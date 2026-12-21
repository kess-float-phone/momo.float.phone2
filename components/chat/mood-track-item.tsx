"use client";

// 聊天設定：心情評估開關（每個角色各自，預設關）。開了每輪回覆後會用輔助 API 多跑一次。
// 常駐 DOM、群聊用 display 收起（同組有指令碼動態插行，條件掛載會讓順序跑掉）。
import { useEffect, useState, type CSSProperties } from "react";
import { HeartPulse } from "lucide-react";
import { Toggle } from "@/components/ui/form";
import { getMoodState, moodBaselineLabel, MOOD_TRACK_EVENT, setMoodTrackEnabled } from "@/lib/mood-tracker";

export function MoodTrackItem({ contactId, isGroup }: { contactId: string; isGroup: boolean }) {
  const [state, setState] = useState(() => getMoodState(contactId));
  useEffect(() => {
    setState(getMoodState(contactId));
    const on = () => setState(getMoodState(contactId));
    window.addEventListener(MOOD_TRACK_EVENT, on);
    return () => window.removeEventListener(MOOD_TRACK_EVENT, on);
  }, [contactId]);

  const desc = state.enabled && state.updatedAt
    ? `現在心情：${moodBaselineLabel(state.baseline)}${state.cooling ? "，覺得你有點冷淡" : ""}`
    : "每輪回覆後多呼叫一次 AI（用輔助 API），讓他記得自己的心情";
  return (
    <div className="menu-item chat-mood-track" style={isGroup ? { display: "none" } : undefined}>
      <span className="chat-info-icon" style={{ "--icon-color": "var(--c-icon-rose, #e57399)" } as CSSProperties}>
        <HeartPulse size={22} strokeWidth={1.75} />
      </span>
      <div className="menu-label-group">
        <span className="menu-label">心情評估</span>
        <span className="menu-desc">{desc}</span>
      </div>
      <div className="menu-right">
        <Toggle checked={state.enabled} onChange={next => setMoodTrackEnabled(contactId, next)} />
      </div>
    </div>
  );
}
