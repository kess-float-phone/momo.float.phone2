// 內容管理客戶端：舉報提交、管理員判定與管理中心操作的統一封裝。

import { connectionErrorText } from "./connection-error-text";

export type ReportContentType = "market_app" | "game" | "game_comment" | "online_doc" | "online_room";

export type ContentReport = {
  id: string;
  contentType: ReportContentType;
  contentId: string;
  contentPreview: string;
  contentOwnerId: string;
  contentOwnerName: string;
  reporterName: string;
  reason: string;
  status: "pending" | "resolved" | "dismissed";
  resolution: string;
  handledBy: string | null;
  handledAt: string | null;
  createdAt: string;
};

export async function moderationApi(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await fetch("/api/moderation/reports", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch((err: unknown) => { throw new Error(connectionErrorText(err) ?? String(err)); });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok || data.ok !== true) {
    throw new Error(String(data.error ?? `內容管理介面失敗（HTTP ${response.status}）`));
  }
  return data;
}

/** 提交舉報。重複舉報同一內容也返回成功（服務端靜默去重）。 */
export async function submitContentReport(input: {
  contentType: ReportContentType;
  contentId: string;
  reason?: string;
  preview?: string;
  ownerId?: string;
  ownerName?: string;
}): Promise<void> {
  await moderationApi({
    action: "submit",
    contentType: input.contentType,
    contentId: input.contentId,
    reason: input.reason ?? "",
    preview: input.preview ?? "",
    ownerId: input.ownerId ?? "",
    ownerName: input.ownerName ?? "",
  });
}

/** 當前登入賬號是否管理員（管理中心入口顯隱用；未登入/未配置一律 false）。 */
export async function fetchIsAdmin(): Promise<boolean> {
  try {
    const data = await moderationApi({ action: "me" });
    return data.isAdmin === true;
  } catch {
    return false;
  }
}

export async function fetchReports(status: "pending" | "resolved" | "dismissed"): Promise<ContentReport[]> {
  const data = await moderationApi({ action: "list", status });
  return Array.isArray(data.reports) ? data.reports as ContentReport[] : [];
}
