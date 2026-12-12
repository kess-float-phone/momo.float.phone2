"use client";

// 小卷工具的預覽彈窗宿主。
//
// 為什麼獨立成一個元件而不是放在 MascotFloat 裡：MascotFloat 在桌寵收成小球時
// 會 `if (state === "widget") return null`，而事件監聽寫在 useEffect 裡、元件
// 渲染 null 也照樣執行——於是 handled 被置為 true、工具報告"已彈出"，但彈窗
// 所在的 JSX 在那個提前返回之後，根本沒機會渲染。使用者從全屏「AI助手」聊天頁
// 呼叫工具時桌寵正是收起狀態，必然踩中。
// 這個宿主掛在桌寵旁邊、不帶任何條件，兩個入口都能彈出來。

import { useEffect, useState } from "react";
import { CustomStatusFrame } from "@/components/chat/custom-status-frame";
import {
  MEETING_INVITE_PREVIEW_EVENT,
  STATUS_BAR_PREVIEW_EVENT,
  type MeetingInvitePreviewEventDetail,
  type MeetingInvitePreviewRequest,
  type StatusBarPreviewEventDetail,
  type StatusBarPreviewRequest,
} from "@/lib/mascot-events";

type MascotCardPreview = {
  kind: "status" | "meeting";
  title: string;
  displayName: string;
  renderHtml: string;
  previewRaw: string;
};

/** 狀態列/邀請卡片都用真實的 CustomStatusFrame 沙盒與高度橋預覽，所見即所得。 */
function CardPreviewDialog({ request, onClose }: { request: MascotCardPreview; onClose: () => void }) {
  return (
    <div
      style={{ position: "fixed", inset: 0, zIndex: 4000, background: "rgba(10,10,14,0.55)", display: "flex", alignItems: "center", justifyContent: "center" }}
      onClick={onClose}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div
        style={{ background: "#1c1d24", borderRadius: 18, padding: "14px 16px 16px", width: "min(88vw, 380px)", maxHeight: "80vh", overflowY: "auto", boxShadow: "0 18px 48px rgba(0,0,0,0.45)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10, gap: 12 }}>
          <span style={{ color: "#f2f2f5", fontSize: "calc(13px*var(--app-text-scale,1))", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {request.title} · {request.displayName}
          </span>
          <button
            type="button"
            onClick={onClose}
            style={{ border: 0, background: "rgba(255,255,255,0.12)", color: "#fff", borderRadius: 10, padding: "4px 12px", fontSize: "calc(12px*var(--app-text-scale,1))", cursor: "pointer", flex: "0 0 auto" }}
          >
            關閉
          </button>
        </div>
        <div style={{ borderRadius: 12, overflow: "hidden", background: "rgba(255,255,255,0.06)", padding: 8 }}>
          <CustomStatusFrame html={request.renderHtml} raw={request.previewRaw} kind={request.kind} title={request.title} />
        </div>
        <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "calc(10.5px*var(--app-text-scale,1))", textAlign: "center", marginTop: 8 }}>
          用示例資料沙箱渲染，不影響已儲存的配置
        </div>
      </div>
    </div>
  );
}

export function MascotPreviewHost() {
  const [preview, setPreview] = useState<MascotCardPreview | null>(null);

  useEffect(() => {
    const statusHandler = (event: Event) => {
      const detail = (event as CustomEvent<StatusBarPreviewEventDetail>).detail;
      if (!detail?.request) return;
      detail.handled = true;
      const request: StatusBarPreviewRequest = detail.request;
      setPreview({ ...request, kind: "status", title: "狀態列預覽" });
    };
    const meetingHandler = (event: Event) => {
      const detail = (event as CustomEvent<MeetingInvitePreviewEventDetail>).detail;
      if (!detail?.request) return;
      detail.handled = true;
      const request: MeetingInvitePreviewRequest = detail.request;
      setPreview({ ...request, kind: "meeting", title: "邀請見面卡片預覽" });
    };
    window.addEventListener(STATUS_BAR_PREVIEW_EVENT, statusHandler);
    window.addEventListener(MEETING_INVITE_PREVIEW_EVENT, meetingHandler);
    return () => {
      window.removeEventListener(STATUS_BAR_PREVIEW_EVENT, statusHandler);
      window.removeEventListener(MEETING_INVITE_PREVIEW_EVENT, meetingHandler);
    };
  }, []);

  if (!preview) return null;
  return <CardPreviewDialog request={preview} onClose={() => setPreview(null)} />;
}
