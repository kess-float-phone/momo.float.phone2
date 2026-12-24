"use client";

import { useEffect } from "react";

// 最外層的兜底：整個畫面都畫不出來時，至少看得到說明、能重新整理。樣式跟「本機資料暫時讀取失敗」同一套，不靠樣式檔。
const BUTTON = { padding: "10px 32px", borderRadius: 20, border: "1px solid rgba(255,255,255,0.2)", background: "rgba(255,255,255,0.08)", color: "#fff", fontSize: 14, cursor: "pointer" } as const;

export function RootCrashScreen({ error, onRetry }: { error: Error; onRetry: () => void }) {
  useEffect(() => { console.warn("[Crash] 整個畫面出錯：", error); }, [error]);
  return (
    <main style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "100dvh", padding: "0 28px", background: "#0c0c12", color: "#e8e8ef" }}>
      <div style={{ maxWidth: 340, textAlign: "center" }}>
        <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 12 }}>畫面出了問題</div>
        <div style={{ fontSize: 13, lineHeight: 1.8, opacity: 0.75, marginBottom: 12 }}>聊天和設定都還在手機裡，沒有刪掉。重新整理通常就好。</div>
        <div style={{ fontSize: 11, lineHeight: 1.6, opacity: 0.5, marginBottom: 20, wordBreak: "break-all" }}>{String(error?.message ?? "").slice(0, 200)}</div>
        <div style={{ display: "flex", gap: 10, justifyContent: "center" }}>
          <button type="button" onClick={() => window.location.reload()} style={BUTTON}>重新整理</button>
          <button type="button" onClick={onRetry} style={BUTTON}>再試一次</button>
        </div>
      </div>
    </main>
  );
}
