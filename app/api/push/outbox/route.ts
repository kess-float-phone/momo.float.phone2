import { NextResponse } from "next/server";

import { getCurrentAccount } from "@/lib/server/account-auth";
import { encodeSupabaseFilter, formatSupabaseRestError, getSupabaseServerConfig, supabaseRestFetch } from "@/lib/server/supabase-rest";

type OutboxRow = {
  id: string;
  session_id: string | null;
  trigger_key: string | null;
  raw_text: string;
  meta: Record<string, unknown> | null;
  created_at: string;
};

const SHARED_PUSH_DISABLED = true;

function sharedPushDisabledResponse() {
  return NextResponse.json({ ok: false, error: "本站共享離線推送回傳已停用。" }, { status: 503 });
}

// 停用後仍有大量舊版客戶端（PWA 快取的老 bundle）按舊邏輯輪詢本介面。
// 響應對所有人相同：讓瀏覽器快取 1 小時、CDN 快取 1 天，把這批殘餘輪詢
// 擋在函式外面（重新部署會清 CDN 快取，未來若恢復共享通道不受影響）。
function cachedSharedPushDisabledResponse() {
  return NextResponse.json(
    { ok: false, error: "本站共享離線推送回傳已停用。" },
    {
      status: 503,
      headers: {
        "Cache-Control": "public, max-age=3600",
        "Netlify-CDN-Cache-Control": "public, durable, s-maxage=86400",
      },
    },
  );
}

export async function GET(request: Request) {
  if (SHARED_PUSH_DISABLED) return cachedSharedPushDisabledResponse();
  try {
    if (!getSupabaseServerConfig()) {
      return NextResponse.json({ ok: false, error: "Supabase 環境變數未配置。" }, { status: 503 });
    }
    const account = await getCurrentAccount(request);
    if (!account) {
      return NextResponse.json({ ok: false, error: "未登入。" }, { status: 401 });
    }
    const result = await supabaseRestFetch<OutboxRow[]>(
      `push_outbox?user_id=eq.${encodeSupabaseFilter(account.id)}&consumed_at=is.null`
      + "&select=id,session_id,trigger_key,raw_text,meta,created_at&order=created_at.asc&limit=20",
    );
    if (!result.ok) {
      return NextResponse.json({ ok: false, error: result.error }, { status: 500 });
    }
    return NextResponse.json({ ok: true, entries: result.data });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: formatSupabaseRestError(err instanceof Error ? err.message : String(err)) },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  if (SHARED_PUSH_DISABLED) return sharedPushDisabledResponse();
  try {
    if (!getSupabaseServerConfig()) {
      return NextResponse.json({ ok: false, error: "Supabase 環境變數未配置。" }, { status: 503 });
    }
    const account = await getCurrentAccount(request);
    if (!account) {
      return NextResponse.json({ ok: false, error: "未登入。" }, { status: 401 });
    }
    const body = await request.json().catch(() => ({})) as { ids?: unknown };
    const ids = Array.isArray(body.ids)
      ? body.ids.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length < 100).slice(0, 50)
      : [];
    if (ids.length === 0) {
      return NextResponse.json({ ok: false, error: "缺少 ids。" }, { status: 400 });
    }
    const idList = ids.map(id => encodeSupabaseFilter(`"${id.replace(/"/g, "")}"`)).join(",");
    const result = await supabaseRestFetch(
      `push_outbox?user_id=eq.${encodeSupabaseFilter(account.id)}&id=in.(${idList})`,
      { method: "PATCH", body: JSON.stringify({ consumed_at: new Date().toISOString() }) },
    );
    if (!result.ok) {
      return NextResponse.json({ ok: false, error: result.error }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: formatSupabaseRestError(err instanceof Error ? err.message : String(err)) },
      { status: 500 },
    );
  }
}
