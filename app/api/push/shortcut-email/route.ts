import { NextResponse } from "next/server";

import { getCurrentAccount } from "@/lib/server/account-auth";
import {
  beginShortcutEmailVerification,
  confirmShortcutEmailVerification,
  getShortcutEmailStatus,
  removeShortcutEmailVerification,
} from "@/lib/server/shortcut-email-service";
import { formatSupabaseRestError, getSupabaseServerConfig } from "@/lib/server/supabase-rest";

// 未配置站點 Supabase 與未登入是兩回事：單機模式下賬號永遠是 local_user，
// 若把配置缺失也報成「請先登入」，自部署使用者會以為要開賬號系統。
const notConfigured = () =>
  NextResponse.json({ ok: false, error: "站點尚未配置 Supabase（部署環境缺 SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY，不是應用內的個人雲），郵件自動通道未開通。請站點主人按 README「郵件自動執行」配置並執行一體指令碼。" }, { status: 503 });

export async function GET(request: Request) {
  try {
    if (!getSupabaseServerConfig()) return notConfigured();
    const account = await getCurrentAccount(request);
    if (!account) return NextResponse.json({ ok: false, error: "請先登入帳號。" }, { status: 401 });
    return NextResponse.json({ ok: true, ...(await getShortcutEmailStatus(account.id)) });
  } catch (err) {
    return NextResponse.json({ ok: false, error: formatSupabaseRestError(err) }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    if (!getSupabaseServerConfig()) return notConfigured();
    const account = await getCurrentAccount(request);
    if (!account) return NextResponse.json({ ok: false, error: "請先登入帳號。" }, { status: 401 });
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const verificationExpiresAt = await beginShortcutEmailVerification(account.id, body.recipient);
    return NextResponse.json({ ok: true, verificationExpiresAt });
  } catch (err) {
    const message = formatSupabaseRestError(err);
    const status = /尚未配置/.test(message) ? 503 : /頻繁/.test(message) ? 429 : /郵箱/.test(message) ? 400 : 500;
    return NextResponse.json({ ok: false, error: message }, { status });
  }
}

export async function PATCH(request: Request) {
  try {
    if (!getSupabaseServerConfig()) return notConfigured();
    const account = await getCurrentAccount(request);
    if (!account) return NextResponse.json({ ok: false, error: "請先登入帳號。" }, { status: 401 });
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const recipient = await confirmShortcutEmailVerification(account.id, body.code);
    return NextResponse.json({ ok: true, recipient, verified: true });
  } catch (err) {
    const message = formatSupabaseRestError(err);
    const status = /驗證碼|請先/.test(message) ? 400 : 500;
    return NextResponse.json({ ok: false, error: message }, { status });
  }
}

export async function DELETE(request: Request) {
  try {
    if (!getSupabaseServerConfig()) return notConfigured();
    const account = await getCurrentAccount(request);
    if (!account) return NextResponse.json({ ok: false, error: "請先登入帳號。" }, { status: 401 });
    await removeShortcutEmailVerification(account.id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ ok: false, error: formatSupabaseRestError(err) }, { status: 500 });
  }
}
