// 個人雲快捷指令通知的同源起跳點：宣告式 Web Push 的 navigate 需要一個
// 本站地址才能被系統原生導航；本路由校驗後 302 到使用者自己 Supabase 閘道器的
// run 入口（閘道器再 302 到 shortcuts://）。純轉發，不讀寫任何資料。

const PERSONAL_RUN_URL_PATTERN =
  /^https:\/\/[a-z0-9-]+\.supabase\.co\/functions\/v1\/ai-phone-push\?action=run&command=cmd_[a-z0-9-]{20,80}&ticket=[a-f0-9]{32}$/i;

export async function GET(request: Request) {
  const to = new URL(request.url).searchParams.get("to") || "";
  if (!PERSONAL_RUN_URL_PATTERN.test(to)) {
    return new Response("連結無效或已過期。", {
      status: 400,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  return new Response(null, {
    status: 302,
    headers: {
      Location: to,
      "Cache-Control": "no-store, max-age=0",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
