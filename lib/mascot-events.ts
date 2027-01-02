// lib/mascot-events.ts
// Unified event bus for mascot ↔ app communication.

import { setMascotContext, type MascotPageContext } from "./mascot-context";

// ── Page → Mascot: context changed ──
export function notifyMascotPageContext(ctx: MascotPageContext) {
  setMascotContext(ctx);
  window.dispatchEvent(new CustomEvent("mascot-page-context", { detail: ctx }));
}

// ── Mascot → Page: fill a field ──
export function mascotFillField(data: { field: string; value: string; _batchId?: string }) {
  window.dispatchEvent(new CustomEvent("mascot-fill-field", { detail: data }));
}

// ── Mascot → Shell: navigate ──
export function mascotNavigate(app: string, mode?: string) {
  window.dispatchEvent(new CustomEvent("mascot-navigate", { detail: { app, mode } }));
}

/** 去別的 App 做一件事，按返回時回到現在這個 App（例：還沒角色，先去「角色」建一位）。backMode：從設定出去的，回來時停在哪一頁 */
export function goAndComeBack(app: "characters" | "settings" | "story" | "appmarket" | "realitybridge", mode?: string, backMode?: string) {
  window.dispatchEvent(new CustomEvent("mascot-navigate", { detail: { app, mode, comeBack: true, ...(backMode ? { backMode } : {}) } }));
}

// ── Mascot → Desktop: widgets / DIY templates changed in kv, re-hydrate ──
export const DESKTOP_WIDGETS_CHANGED_EVENT = "mascot-widgets-changed";

export function notifyDesktopWidgetsChanged() {
  window.dispatchEvent(new CustomEvent(DESKTOP_WIDGETS_CHANGED_EVENT));
}

// ── Mascot → UI: open DIY widget preview dialog ──
export const DIY_WIDGET_PREVIEW_EVENT = "mascot-diy-widget-preview";

export type DiyWidgetPreviewRequest = {
  templateId: string;
  name: string;
  size: string;
  htmlString: string;
};

export type DiyWidgetPreviewEventDetail = {
  request: DiyWidgetPreviewRequest;
  /** 由前端處理器置 true；派發後仍為 false 說明沒有掛載彈窗宿主 */
  handled: boolean;
};

export function requestDiyWidgetPreview(request: DiyWidgetPreviewRequest): boolean {
  const detail: DiyWidgetPreviewEventDetail = { request, handled: false };
  window.dispatchEvent(new CustomEvent<DiyWidgetPreviewEventDetail>(DIY_WIDGET_PREVIEW_EVENT, { detail }));
  return detail.handled;
}

// ── Mascot → UI: open online-chat status bar preview dialog ──
export const STATUS_BAR_PREVIEW_EVENT = "mascot-status-bar-preview";

export type StatusBarPreviewRequest = {
  /** 會話展示名，僅用於彈窗標題 */
  displayName: string;
  /** 輸出渲染：完整 HTML（沙盒 iframe 執行） */
  renderHtml: string;
  /** 示例資料：[狀態列] 殼內原文的樣例，注入 window.STATUS_RAW */
  previewRaw: string;
};

export type StatusBarPreviewEventDetail = {
  request: StatusBarPreviewRequest;
  /** 由前端處理器置 true；派發後仍為 false 說明沒有掛載彈窗宿主 */
  handled: boolean;
};

export function requestStatusBarPreview(request: StatusBarPreviewRequest): boolean {
  const detail: StatusBarPreviewEventDetail = { request, handled: false };
  window.dispatchEvent(new CustomEvent<StatusBarPreviewEventDetail>(STATUS_BAR_PREVIEW_EVENT, { detail }));
  return detail.handled;
}

// ── Mascot → UI: open meeting invitation card preview dialog ──
export const MEETING_INVITE_PREVIEW_EVENT = "mascot-meeting-invite-preview";

export type MeetingInvitePreviewRequest = {
  /** 彈窗標題中的來源說明。 */
  displayName: string;
  /** 完整 HTML/CSS/JS，使用與真實邀請卡片相同的沙盒渲染器。 */
  renderHtml: string;
  /** 邀請卡片示例原文，注入 window.STATUS_RAW。 */
  previewRaw: string;
};

export type MeetingInvitePreviewEventDetail = {
  request: MeetingInvitePreviewRequest;
  handled: boolean;
};

export function requestMeetingInvitePreview(request: MeetingInvitePreviewRequest): boolean {
  const detail: MeetingInvitePreviewEventDetail = { request, handled: false };
  window.dispatchEvent(new CustomEvent<MeetingInvitePreviewEventDetail>(MEETING_INVITE_PREVIEW_EVENT, { detail }));
  return detail.handled;
}
