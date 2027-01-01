"use client";

// 設定 › 關於與宣告 › 上次當掉前停在哪：整頁被系統關掉時查原因，只有 App 名稱和動作。
import { useState } from "react";
import { BottomSheet } from "@/components/ui/modal";
import { EmptyState } from "@/components/ui/primitives";
import { SettingRow } from "@/components/ui/setting-row";
import { crashLines } from "@/lib/last-stop";

export function CrashNotesSheet({ onClose }: { onClose: () => void }) {
  const [lines] = useState(() => crashLines());
  return (
    <BottomSheet title="上次當掉前停在哪" onClose={onClose}>
      {lines.length
        ? <div className="menu-group">{lines.map(line => <SettingRow key={line.id} label={line.where} desc={`${line.when}${line.before ? `。前面：${line.before}` : ""}`} />)}</div>
        : <EmptyState message="還沒有紀錄。Float 突然整頁重開後，這裡會寫停在哪個 App、剛做了什麼，不記任何內容。" />}
    </BottomSheet>
  );
}
