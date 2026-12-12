import { NextResponse } from "next/server";

import { cleanAccountText } from "@/lib/server/account-auth";
import { encryptPushJobPayload } from "@/lib/server/push-job-crypto";
import { getOrCreatePushPayloadKey } from "@/lib/server/push-service";
import { encodeSupabaseFilter, formatSupabaseRestError, getSupabaseServerConfig, supabaseRestFetch } from "@/lib/server/supabase-rest";

/**
 * 快捷指令喚醒入口（無登入態，憑 bridge_token 認賬號）：
 * 上傳事件到收件箱後呼叫一次，服務端 45 秒後掃描——若 App 活著，
 * 本地輪詢（20s）會先拉走事件，掃描自然落空；App 被殺才由服務端接管。
 */
const SCAN_DELAY_MS = 45_000;

async function handleWake(request: Request, bodyToken: string) {
  try {
    const supabase = getSupabaseServerConfig();
    if (!supabase) {
      return NextResponse.json({ ok: false, error: "Supabase 環境變數未配置。" }, { status: 503 });
    }
    const url = new URL(request.url);
    const token = bodyToken || cleanAccountText(url.searchParams.get("token"), 100);
    if (!token) {
      return NextResponse.json({ ok: false, error: "缺少 token。" }, { status: 400 });
    }
    const config = await supabaseRestFetch<{ user_id: string }[]>(
      `push_bridge_config?bridge_token=eq.${encodeSupabaseFilter(token)}&select=user_id&limit=1`,
    );
    if (!config.ok) {
      return NextResponse.json({ ok: false, error: config.error }, { status: 500 });
    }
    const userId = config.data[0]?.user_id;
    if (!userId) {
      return NextResponse.json({ ok: false, error: "令牌無效。" }, { status: 403 });
    }

    // 同名掃描任務冪等覆蓋：多個事件連續敲門只保留一次掃描（掃描會拉走全部）。
    // 預刪除不限狀態——push_jobs_trigger_idx 是全狀態唯一索引，上次掃描留下的
    // done/failed 行不清掉會讓後續所有喚醒撞唯一約束（首次成功、之後全失敗）
    const triggerKey = `bridge:scan:${userId}`;
    const filter = `push_jobs?user_id=eq.${encodeSupabaseFilter(userId)}&trigger_key=eq.${encodeSupabaseFilter(triggerKey)}`;
    await supabaseRestFetch(filter, { method: "DELETE" });
    const insert = await supabaseRestFetch("push_jobs", {
      method: "POST",
      body: JSON.stringify([{
        id: `job_${crypto.randomUUID()}`,
        user_id: userId,
        trigger_key: triggerKey,
        kind: "bridge_scan",
        execute_at: new Date(Date.now() + SCAN_DELAY_MS).toISOString(),
        status: "pending",
        payload: encryptPushJobPayload(JSON.stringify({ kind: "bridge_scan" }), await getOrCreatePushPayloadKey()),
      }]),
    });
    if (!insert.ok) {
      // 併發喚醒（快捷指令裡放兩個喚醒步驟/連續觸發）：另一次呼叫剛插完，
      // 掃描已經排上了，對本次也算成功
      if (/duplicate key/i.test(insert.error || "")) {
        return NextResponse.json({ ok: true, note: "scan already scheduled" });
      }
      return NextResponse.json({ ok: false, error: insert.error }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: formatSupabaseRestError(err instanceof Error ? err.message : String(err)) },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  return handleWake(request, cleanAccountText(body.token, 100));
}

/** 快捷指令「獲取 URL 內容」預設發 GET——同樣支援，token 走查詢引數。 */
export async function GET(request: Request) {
  return handleWake(request, "");
}
