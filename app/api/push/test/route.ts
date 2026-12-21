import { NextResponse } from "next/server";

import { getCurrentAccount } from "@/lib/server/account-auth";
import { resolvePushSubject, sendPushToUser } from "@/lib/server/push-service";
import { formatSupabaseRestError, getSupabaseServerConfig } from "@/lib/server/supabase-rest";

export async function POST(request: Request) {
  try {
    if (!getSupabaseServerConfig()) {
      return NextResponse.json({ ok: false, error: "Supabase 環境變數未配置。" }, { status: 503 });
    }
    const account = await getCurrentAccount(request);
    if (!account) {
      return NextResponse.json({ ok: false, error: "未登入。" }, { status: 401 });
    }
    // 留出殺後臺的時間窗：請求收到後等 6 秒再發送（客戶端此時可能已經被殺，無妨）。
    await new Promise(resolve => setTimeout(resolve, 6000));
    const result = await sendPushToUser(account.id, {
      title: "小手機",
      body: "離線推送已連通。關掉後台也能收到這樣的通知。",
      tag: "push-test",
      url: new URL("/", request.url).toString(),
    }, resolvePushSubject(request.url));
    if (result.total === 0) {
      return NextResponse.json({ ok: false, error: "目前帳號沒有任何推送訂閱，請先開啟離線推送。" }, { status: 400 });
    }
    if (result.sent === 0) {
      return NextResponse.json({ ok: false, error: `傳送失敗：${result.errors[0] || "未知錯誤"}` }, { status: 500 });
    }
    return NextResponse.json({ ok: true, sent: result.sent, total: result.total });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: formatSupabaseRestError(err instanceof Error ? err.message : String(err)) },
      { status: 500 },
    );
  }
}
