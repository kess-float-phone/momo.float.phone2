import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";

import { getCurrentAccount } from "@/lib/server/account-auth";
import { encodeSupabaseFilter, formatSupabaseRestError, getSupabaseServerConfig, supabaseRestFetch } from "@/lib/server/supabase-rest";

// 應用包下載：登入 → 校驗條目 → 限頻留痕 → 換髮短時簽名 URL。
// 包直鏈不再對非作者下發（儲存桶應設為私有，見 docs/custom-app-market-supabase.sql），
// 匿名批次爬取從此需要賬號、受限速、全程留痕，可配合封號處置。

const CUSTOM_APP_PACKAGE_BUCKET = "custom-app-market-packages";
const DOWNLOADS_PER_HOUR = 30;
const SIGN_TTL_SECONDS = 120;

type PackageRow = {
  id: string;
  package_path: string;
  package_url: string;
  review_status: string;
  author_id: string;
};

export async function POST(request: Request) {
  try {
    const config = getSupabaseServerConfig();
    if (!config) return NextResponse.json({ ok: false, error: "服務端未配置 Supabase。" }, { status: 503 });
    const account = await getCurrentAccount(request);
    if (!account) return NextResponse.json({ ok: false, error: "請先登入帳號再下載應用包。" }, { status: 401 });
    if (account.status === "disabled") return NextResponse.json({ ok: false, error: "目前帳號已被停用。" }, { status: 403 });

    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const id = String(body.id ?? "").trim();
    if (!id) return NextResponse.json({ ok: false, error: "缺少應用 id。" }, { status: 400 });

    const found = await supabaseRestFetch<PackageRow[]>(
      `custom_app_market_apps?id=eq.${encodeSupabaseFilter(id)}&deleted_at=is.null&select=id,package_path,package_url,review_status,author_id&limit=1`,
    );
    if (!found.ok) return NextResponse.json({ ok: false, error: found.error }, { status: 500 });
    const app = found.data[0];
    if (!app) return NextResponse.json({ ok: false, error: "應用不存在或已下架。" }, { status: 404 });
    if (app.review_status !== "approved" && app.author_id !== account.id) {
      return NextResponse.json({ ok: false, error: "應用尚未通過稽核。" }, { status: 403 });
    }

    // 限頻 + 留痕：防批次爬取；作者取自己的包不佔額度不記賬。
    // 下載日誌表缺失（存量庫未跑新版 SQL）時放行不攔，僅失去限頻能力。
    if (app.author_id !== account.id) {
      const cutoff = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const recent = await supabaseRestFetch<Array<{ id: string }>>(
        `custom_app_package_downloads?account_id=eq.${encodeSupabaseFilter(account.id)}`
        + `&created_at=gt.${encodeURIComponent(cutoff)}&select=id&limit=${DOWNLOADS_PER_HOUR + 1}`,
      );
      if (recent.ok && recent.data.length >= DOWNLOADS_PER_HOUR) {
        return NextResponse.json(
          { ok: false, error: `下載太頻繁（每小時上限 ${DOWNLOADS_PER_HOUR} 個包），請稍後再試。` },
          { status: 429 },
        );
      }
      await supabaseRestFetch("custom_app_package_downloads", {
        method: "POST",
        body: JSON.stringify([{
          id: `dl_${Date.now().toString(36)}_${randomBytes(5).toString("hex")}`,
          app_row_id: app.id,
          account_id: account.id,
        }]),
      }).catch(() => undefined);
    }

    // 極早期的行可能沒存 package_path，從公開直鏈裡兜底推導
    let path = String(app.package_path ?? "").trim();
    if (!path) {
      const match = String(app.package_url ?? "").match(/\/object\/public\/[^/]+\/(.+)$/);
      path = match ? decodeURIComponent(match[1]) : "";
    }
    if (!path) return NextResponse.json({ ok: false, error: "應用包路徑缺失，請聯絡作者重新發布。" }, { status: 500 });

    const sign = await fetch(`${config.url}/storage/v1/object/sign/${CUSTOM_APP_PACKAGE_BUCKET}/${path}`, {
      method: "POST",
      headers: {
        apikey: config.key,
        Authorization: `Bearer ${config.key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ expiresIn: SIGN_TTL_SECONDS }),
    });
    const signData = await sign.json().catch(() => ({})) as { signedURL?: string };
    if (!sign.ok || !signData.signedURL) {
      // 簽名失敗（如物件缺失/儲存異常）：桶還是公開狀態的老部署回落直鏈，保證不斷檔
      if (app.package_url) return NextResponse.json({ ok: true, url: app.package_url, fallback: true });
      return NextResponse.json({ ok: false, error: "生成下載連結失敗，請稍後再試。" }, { status: 500 });
    }
    return NextResponse.json({ ok: true, url: `${config.url}/storage/v1${signData.signedURL}`, expiresIn: SIGN_TTL_SECONDS });
  } catch (err) {
    return NextResponse.json({ ok: false, error: formatSupabaseRestError(err) }, { status: 500 });
  }
}
