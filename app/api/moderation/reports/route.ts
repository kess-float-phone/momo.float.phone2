import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";

import { getCurrentAccount } from "@/lib/server/account-auth";
import { getModeratorContext, isAdminAccount } from "@/lib/server/admin-auth";
import { encodeSupabaseFilter, formatSupabaseRestError, getSupabaseServerConfig, supabaseRestFetch } from "@/lib/server/supabase-rest";
import { isSelfHostedModeEnabled } from "@/lib/self-hosting";

// 內容管理：舉報提交（登入使用者）+ 舉報處置/下架/封號（管理員）。
// 覆蓋應用市場 APP、遊戲大廳遊戲與評論、聯機雲文件、聯機房間。

const CONTENT_TYPES = new Set(["market_app", "game", "game_comment", "online_doc", "online_room"]);
const MAX_PENDING_PER_REPORTER = 20;

type ReportRow = {
  id: string;
  content_type: string;
  content_id: string;
  content_preview: string;
  content_owner_id: string;
  content_owner_name: string;
  reporter_id: string;
  reporter_name: string;
  reason: string;
  status: "pending" | "resolved" | "dismissed";
  resolution: string;
  handled_by: string | null;
  handled_at: string | null;
  created_at: string;
};

const REPORT_COLUMNS = "id,content_type,content_id,content_preview,content_owner_id,content_owner_name,reporter_id,reporter_name,reason,status,resolution,handled_by,handled_at,created_at";

function publicReport(row: ReportRow) {
  return {
    id: row.id,
    contentType: row.content_type,
    contentId: row.content_id,
    contentPreview: row.content_preview,
    contentOwnerId: row.content_owner_id,
    contentOwnerName: row.content_owner_name,
    reporterName: row.reporter_name,
    reason: row.reason,
    status: row.status,
    resolution: row.resolution,
    handledBy: row.handled_by,
    handledAt: row.handled_at,
    createdAt: row.created_at,
  };
}

/** 服務端補全聯機內容的摘要與作者（其他型別由客戶端提交時攜帶）。 */
async function resolveOnlineContentInfo(contentType: string, contentId: string): Promise<{ preview: string; ownerId: string; ownerName: string } | null> {
  if (contentType === "online_doc") {
    const found = await supabaseRestFetch<{ data: unknown; owner_id: string; owner_name: string; collection: string }[]>(
      `online_cloud_docs?id=eq.${encodeSupabaseFilter(contentId)}&select=data,owner_id,owner_name,collection&limit=1`,
    );
    const doc = found.ok ? found.data[0] : null;
    if (!doc) return null;
    return {
      preview: `[${doc.collection}] ${JSON.stringify(doc.data ?? {}).slice(0, 300)}`,
      ownerId: doc.owner_id,
      ownerName: doc.owner_name,
    };
  }
  if (contentType === "online_room") {
    const found = await supabaseRestFetch<{ title: string; host_user_id: string; host_name: string; namespace: string }[]>(
      `online_rooms?id=eq.${encodeSupabaseFilter(contentId)}&select=title,host_user_id,host_name,namespace&limit=1`,
    );
    const room = found.ok ? found.data[0] : null;
    if (!room) return null;
    return {
      preview: `[${room.namespace}] ${room.title || "(無標題房間)"}`,
      ownerId: room.host_user_id,
      ownerName: room.host_name,
    };
  }
  return null;
}

/** 軟刪除遊戲評論及其全部樓中樓回覆，返回刪除條數。 */
async function takedownGameComment(commentId: string): Promise<number> {
  const found = await supabaseRestFetch<{ id: string; game_id: string }[]>(
    `game_hall_comments?id=eq.${encodeSupabaseFilter(commentId)}&deleted_at=is.null&select=id,game_id&limit=1`,
  );
  const comment = found.ok ? found.data[0] : null;
  if (!comment) return 0;
  const all = await supabaseRestFetch<{ id: string; parent_id: string | null }[]>(
    `game_hall_comments?game_id=eq.${encodeSupabaseFilter(comment.game_id)}&deleted_at=is.null&select=id,parent_id&limit=1000`,
  );
  const rows = all.ok ? all.data : [];
  const childrenOf = new Map<string, string[]>();
  for (const row of rows) {
    if (!row.parent_id) continue;
    const list = childrenOf.get(row.parent_id) ?? [];
    list.push(row.id);
    childrenOf.set(row.parent_id, list);
  }
  const deleteIds = [commentId];
  for (let i = 0; i < deleteIds.length; i += 1) {
    for (const child of childrenOf.get(deleteIds[i]) ?? []) deleteIds.push(child);
  }
  await supabaseRestFetch(
    `game_hall_comments?id=in.(${deleteIds.map(encodeSupabaseFilter).join(",")})`,
    { method: "PATCH", body: JSON.stringify({ deleted_at: new Date().toISOString() }) },
  );
  return deleteIds.length;
}

/** 按內容型別執行下架，返回處理說明。 */
async function takedownContent(contentType: string, contentId: string): Promise<string> {
  const now = new Date().toISOString();
  if (contentType === "market_app") {
    await supabaseRestFetch(`custom_app_market_apps?id=eq.${encodeSupabaseFilter(contentId)}`, {
      method: "PATCH", body: JSON.stringify({ deleted_at: now, updated_at: now }),
    });
    return "已下架市場應用";
  }
  if (contentType === "game") {
    await supabaseRestFetch(`game_hall_games?id=eq.${encodeSupabaseFilter(contentId)}`, {
      method: "PATCH", body: JSON.stringify({ deleted_at: now, updated_at: now }),
    });
    return "已下架遊戲";
  }
  if (contentType === "game_comment") {
    const count = await takedownGameComment(contentId);
    return count > 0 ? `已刪除評論（含 ${count - 1} 條回覆）` : "評論已不存在";
  }
  if (contentType === "online_doc") {
    await supabaseRestFetch(`online_cloud_docs?id=eq.${encodeSupabaseFilter(contentId)}`, {
      method: "PATCH", body: JSON.stringify({ deleted_at: now, updated_at: now }),
    });
    return "已刪除雲端共享內容";
  }
  if (contentType === "online_room") {
    await supabaseRestFetch(`online_rooms?id=eq.${encodeSupabaseFilter(contentId)}`, {
      method: "PATCH", body: JSON.stringify({ status: "closed", closed_at: now, updated_at: now }),
    });
    return "已關閉聯機房間";
  }
  return "未知內容型別";
}

async function resolveReport(reportId: string, resolution: string, actorLabel: string, status: "resolved" | "dismissed"): Promise<void> {
  await supabaseRestFetch(`content_reports?id=eq.${encodeSupabaseFilter(reportId)}`, {
    method: "PATCH",
    body: JSON.stringify({ status, resolution, handled_by: actorLabel, handled_at: new Date().toISOString() }),
  });
}

export async function POST(request: NextRequest) {
  try {
    if (isSelfHostedModeEnabled()) {
      return NextResponse.json({ ok: false, error: "內容管理需要帳號系統（聯機模式），單機模式暫不支援。" }, { status: 400 });
    }
    if (!getSupabaseServerConfig()) {
      return NextResponse.json({ ok: false, error: "服務端未配置 Supabase。" }, { status: 503 });
    }

    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const action = String(body.action ?? "").trim();

    // ── 任意登入使用者：查詢自己是否管理員（管理中心入口顯隱用）──
    if (action === "me") {
      const account = await getCurrentAccount(request);
      const isAdmin = account ? await isAdminAccount(account) : false;
      return NextResponse.json({ ok: true, isAdmin });
    }

    // ── 任意登入使用者：提交舉報 ──
    if (action === "submit") {
      const account = await getCurrentAccount(request);
      if (!account) return NextResponse.json({ ok: false, error: "請先登入帳號。" }, { status: 401 });
      if (account.status === "disabled") return NextResponse.json({ ok: false, error: "目前帳號已被停用。" }, { status: 403 });

      const contentType = String(body.contentType ?? "").trim();
      const contentId = String(body.contentId ?? "").trim();
      const reason = String(body.reason ?? "").slice(0, 500);
      if (!CONTENT_TYPES.has(contentType) || !contentId) {
        return NextResponse.json({ ok: false, error: "舉報引數無效。" }, { status: 400 });
      }

      const pendingCount = await supabaseRestFetch<{ id: string }[]>(
        `content_reports?reporter_id=eq.${encodeSupabaseFilter(account.id)}&status=eq.pending&select=id&limit=${MAX_PENDING_PER_REPORTER + 1}`,
      );
      if (pendingCount.ok && pendingCount.data.length >= MAX_PENDING_PER_REPORTER) {
        return NextResponse.json({ ok: false, error: "你有太多待處理舉報，請等待管理員處理後再提交。" }, { status: 429 });
      }

      // 聯機內容由服務端補全摘要與作者；其他型別信任客戶端攜帶（管理員處置前自會核實）
      let preview = String(body.preview ?? "").slice(0, 300);
      let ownerId = String(body.ownerId ?? "").slice(0, 160);
      let ownerName = String(body.ownerName ?? "").slice(0, 160);
      if (contentType === "online_doc" || contentType === "online_room") {
        const info = await resolveOnlineContentInfo(contentType, contentId);
        if (!info) return NextResponse.json({ ok: false, error: "被舉報的內容不存在。" }, { status: 404 });
        preview = info.preview.slice(0, 300);
        ownerId = info.ownerId;
        ownerName = info.ownerName;
      }

      const insert = await supabaseRestFetch<ReportRow[]>("content_reports", {
        method: "POST",
        headers: { Prefer: "return=representation,resolution=ignore-duplicates" },
        body: JSON.stringify([{
          id: `rpt_${Date.now().toString(36)}_${randomBytes(5).toString("hex")}`,
          content_type: contentType,
          content_id: contentId,
          content_preview: preview,
          content_owner_id: ownerId,
          content_owner_name: ownerName,
          reporter_id: account.id,
          reporter_name: account.displayName || account.username,
          reason,
        }]),
      });
      if (!insert.ok) return NextResponse.json({ ok: false, error: insert.error }, { status: 500 });
      // 重複舉報（唯一索引去重）也返回成功，不給刷舉報的人反饋面
      return NextResponse.json({ ok: true });
    }

    // ── 以下全部需要管理員 ──
    const moderator = await getModeratorContext(request);
    if (!moderator) {
      return NextResponse.json({ ok: false, error: "需要管理員許可權。" }, { status: 403 });
    }

    if (action === "list") {
      const status = ["pending", "resolved", "dismissed"].includes(String(body.status)) ? String(body.status) : "pending";
      const found = await supabaseRestFetch<ReportRow[]>(
        `content_reports?status=eq.${status}&select=${REPORT_COLUMNS}&order=created_at.desc&limit=100`,
      );
      if (!found.ok) return NextResponse.json({ ok: false, error: found.error }, { status: 500 });
      return NextResponse.json({ ok: true, reports: found.data.map(publicReport) });
    }

    if (action === "dismiss" || action === "takedown") {
      const reportId = String(body.reportId ?? "").trim();
      if (!reportId) return NextResponse.json({ ok: false, error: "缺少 reportId。" }, { status: 400 });
      const found = await supabaseRestFetch<ReportRow[]>(
        `content_reports?id=eq.${encodeSupabaseFilter(reportId)}&select=${REPORT_COLUMNS}&limit=1`,
      );
      const report = found.ok ? found.data[0] : null;
      if (!report) return NextResponse.json({ ok: false, error: "舉報不存在。" }, { status: 404 });

      if (action === "dismiss") {
        await resolveReport(reportId, "舉報被駁回", moderator.actorLabel, "dismissed");
        return NextResponse.json({ ok: true });
      }
      const resolution = await takedownContent(report.content_type, report.content_id);
      await resolveReport(reportId, resolution, moderator.actorLabel, "resolved");
      // 同一內容的其他待處理舉報一併結掉
      await supabaseRestFetch(
        `content_reports?content_type=eq.${encodeSupabaseFilter(report.content_type)}&content_id=eq.${encodeSupabaseFilter(report.content_id)}&status=eq.pending`,
        {
          method: "PATCH",
          body: JSON.stringify({ status: "resolved", resolution: `${resolution}（合併處理）`, handled_by: moderator.actorLabel, handled_at: new Date().toISOString() }),
        },
      ).catch(() => undefined);
      return NextResponse.json({ ok: true, resolution });
    }

    // 直接下架（不經舉報，管理員在內容頁操作或按 contentType+contentId 處置）
    if (action === "takedownContent") {
      const contentType = String(body.contentType ?? "").trim();
      const contentId = String(body.contentId ?? "").trim();
      if (!CONTENT_TYPES.has(contentType) || !contentId) {
        return NextResponse.json({ ok: false, error: "引數無效。" }, { status: 400 });
      }
      const resolution = await takedownContent(contentType, contentId);
      return NextResponse.json({ ok: true, resolution });
    }

    if (action === "findUser") {
      const username = String(body.username ?? "").trim();
      if (!username) return NextResponse.json({ ok: false, error: "缺少 username。" }, { status: 400 });
      const found = await supabaseRestFetch<{ id: string; username: string; display_name: string; status: string }[]>(
        `app_users?username=eq.${encodeSupabaseFilter(username)}&select=id,username,display_name,status&limit=1`,
      );
      if (!found.ok) return NextResponse.json({ ok: false, error: found.error }, { status: 500 });
      const user = found.data[0];
      return NextResponse.json({
        ok: true,
        user: user ? { id: user.id, username: user.username, displayName: user.display_name, status: user.status } : null,
      });
    }

    if (action === "banUser" || action === "unbanUser") {
      const userId = String(body.userId ?? "").trim();
      if (!userId) return NextResponse.json({ ok: false, error: "缺少 userId。" }, { status: 400 });
      if (moderator.account && userId === moderator.account.id) {
        return NextResponse.json({ ok: false, error: "不能封禁自己。" }, { status: 400 });
      }
      // 不允許封禁其他管理員
      const target = await supabaseRestFetch<{ role?: string | null }[]>(
        `app_users?id=eq.${encodeSupabaseFilter(userId)}&select=role&limit=1`,
      ).catch(() => null);
      if (action === "banUser" && target?.ok && target.data[0]?.role === "admin") {
        return NextResponse.json({ ok: false, error: "不能封禁管理員帳號。" }, { status: 400 });
      }
      const updated = await supabaseRestFetch<{ id: string }[]>(
        `app_users?id=eq.${encodeSupabaseFilter(userId)}&select=id`,
        {
          method: "PATCH",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({ status: action === "banUser" ? "disabled" : "active", updated_at: new Date().toISOString() }),
        },
      );
      if (!updated.ok) return NextResponse.json({ ok: false, error: updated.error }, { status: 500 });
      if (updated.data.length === 0) return NextResponse.json({ ok: false, error: "使用者不存在。" }, { status: 404 });
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ ok: false, error: "未知 action。" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: formatSupabaseRestError(err) },
      { status: 500 },
    );
  }
}
