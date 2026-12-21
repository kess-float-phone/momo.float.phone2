"use client";

// 他在睡覺或很忙時的小提示：訊息先放著，時段結束自動回；可以按鈕硬要他回。
import { useEffect, useState } from "react";
import { CHAT_REQUEST_REPLY_EVENT, loadChatMessages } from "@/lib/chat-storage";
import { REPLY_HOLD_EVENT, bypassReplyHoldOnce, clearReplyHold, getReplyHold, type ReplyHold } from "@/lib/reply-hold";

function requestReplyNow(sessionId: string, reason: "forced" | "woke" = "forced") {
  bypassReplyHoldOnce(sessionId, reason);
  window.dispatchEvent(new CustomEvent(CHAT_REQUEST_REPLY_EVENT, { detail: { sessionId } }));
}

/** 目前有沒有延後回覆（聊天室用來決定已讀要不要顯示）。 */
export function useReplyHold(sessionId: string): ReplyHold | null {
  const [hold, setHold] = useState<ReplyHold | null>(() => getReplyHold(sessionId));
  useEffect(() => {
    const check = () => setHold(getReplyHold(sessionId));
    check();
    window.addEventListener(REPLY_HOLD_EVENT, check);
    return () => window.removeEventListener(REPLY_HOLD_EVENT, check);
  }, [sessionId]);
  return hold;
}

export function ReplyHoldBanner({ sessionId, characterId }: { sessionId: string; characterId?: string }) {
  const [hold, setHold] = useState<ReplyHold | null>(() => getReplyHold(sessionId));

  useEffect(() => {
    const check = () => {
      const h = getReplyHold(sessionId);
      if (h && Date.now() >= h.untilMs) {
        // 時段結束（或 App 重新打開時已過）：訊息還沒被回就補回覆
        const last = [...loadChatMessages(sessionId)].reverse().find(m => m.role !== "system" && m.role !== "tool");
        if (last && last.role === "user") requestReplyNow(sessionId, "woke");
        else clearReplyHold(sessionId);
        setHold(null);
        return;
      }
      setHold(h);
    };
    const onEvent = (e: Event) => {
      const id = (e as CustomEvent<{ sessionId?: string }>).detail?.sessionId;
      if (!id || id === sessionId) check();
    };
    check();
    const timer = window.setInterval(check, 30_000);
    window.addEventListener(REPLY_HOLD_EVENT, onEvent);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(REPLY_HOLD_EVENT, onEvent);
    };
  }, [sessionId]);

  if (!hold) return null;
  const sleeping = hold.kind === "sleep";
  return (
    <div className="chat-reply-hold-banner chat-room-main-pane" role="status">
      <button
        type="button"
        className="chat-reply-hold-text"
        onClick={() => window.dispatchEvent(new CustomEvent("float-open-now-panel", { detail: { characterId } }))}
      >
        {sleeping ? "他在睡覺，醒來會回你" : "他在忙，有空會回"}
        <span className="chat-reply-hold-more">看他在幹嘛</span>
      </button>
      <button type="button" className="chat-reply-hold-btn" onClick={() => requestReplyNow(sessionId)}>
        {sleeping ? "叫醒他" : "硬要他回"}
      </button>
    </div>
  );
}
