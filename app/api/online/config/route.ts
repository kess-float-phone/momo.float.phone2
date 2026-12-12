import { NextResponse } from "next/server";

import { getSupabaseServerConfig } from "@/lib/server/supabase-rest";

// 聯機執行時配置：瀏覽器直連 Supabase Realtime 需要專案 URL 和 anon key。
// anon key 是 Supabase 設計上可公開的金鑰（資料表已全部啟用 RLS 且只走
// service key），這裡只是把它從服務端環境變數轉交給前端，省去構建期注入。
// 響應只由環境變數決定,同一部署內恆定:CDN 快取 1 小時,把每個客戶端啟動時的
// 這次函式呼叫合併掉(改環境變數後重新部署即生效,最壞晚 1 小時)。
const CACHE_HEADERS = {
  "Cache-Control": "public, max-age=0, must-revalidate",
  "Netlify-CDN-Cache-Control": "public, durable, s-maxage=3600, stale-while-revalidate=86400",
} as const;

export async function GET() {
  const config = getSupabaseServerConfig();
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "").trim();
  if (!config || !anonKey) {
    return NextResponse.json({ ok: true, configured: false }, { headers: CACHE_HEADERS });
  }
  return NextResponse.json({
    ok: true,
    configured: true,
    supabaseUrl: config.url,
    anonKey,
  }, { headers: CACHE_HEADERS });
}
