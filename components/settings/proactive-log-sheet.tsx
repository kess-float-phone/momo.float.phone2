"use client";

// 設定 › 主動功能 › 最近的主動訊息：通知跳了卻找不到時查原因，不記內容。
import { useEffect, useState } from "react";
import { BottomSheet } from "@/components/ui/modal";
import { EmptyState } from "@/components/ui/primitives";
import { SettingRow } from "@/components/ui/setting-row";
import { PROACTIVE_LOG_EVENT, proactiveLines } from "@/lib/proactive-log";

export function ProactiveLogSheet({ onClose }: { onClose: () => void }) {
  const [lines, setLines] = useState(() => proactiveLines());
  useEffect(() => {
    const refresh = () => setLines(proactiveLines());
    window.addEventListener(PROACTIVE_LOG_EVENT, refresh);
    return () => window.removeEventListener(PROACTIVE_LOG_EVENT, refresh);
  }, []);
  return (
    <BottomSheet title="最近的主動訊息" onClose={onClose}>
      {lines.length
        ? <div className="menu-group">{lines.map(line => <SettingRow key={line.id} label={line.who} desc={line.what} value={line.placed ? undefined : "沒放"} />)}</div>
        : <EmptyState message="還沒有紀錄。他主動傳訊息後，這裡會寫幾點、哪一種、有沒有放進聊天。" />}
    </BottomSheet>
  );
}
