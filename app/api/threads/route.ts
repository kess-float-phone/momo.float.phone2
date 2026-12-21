// app/api/threads/route.ts — 脆（Threads）唯讀代理。
// 只走官方 Threads API（graph.threads.com），只讀自己的個人資料與貼文，
// 並替使用者把長效權杖延長 60 天（官方要求在伺服器端呼叫）。
// 不發文、不按讚、不抓網頁。權杖每次由裝置帶來，伺服器不存、不寫日誌。

import { NextResponse } from "next/server";

export const maxDuration = 30;

const GRAPH = "https://graph.threads.com";
const FETCH_TIMEOUT_MS = 12000;
const POST_FIELDS = "id,text,timestamp,permalink,media_type,media_url,thumbnail_url,username";
const PROFILE_FIELDS = "id,username,name,threads_profile_picture_url";

type Action = "profile" | "posts" | "refresh";

function isAction(value: unknown): value is Action {
  return value === "profile" || value === "posts" || value === "refresh";
}

async function graphGet(path: string, params: Record<string, string>) {
  const url = new URL(path, GRAPH);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { cache: "no-store", signal: controller.signal });
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || !data || data.error) {
      const err = (data?.error ?? null) as { message?: unknown; code?: unknown } | null;
      const code = typeof err?.code === "number" ? err.code : res.status;
      // 190 = 權杖無效或過期
      const message = code === 190 || res.status === 401
        ? "權杖無效或已過期，請重新貼上新的權杖。"
        : `Threads 回應錯誤（${code}）`;
      return { ok: false as const, status: code === 190 ? 401 : 502, message };
    }
    return { ok: true as const, data };
  } catch {
    return { ok: false as const, status: 504, message: "連不上 Threads，請稍後再試。" };
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const action = body?.action;
  const token = typeof body?.token === "string" ? body.token.trim() : "";
  if (!isAction(action)) return NextResponse.json({ error: "不支援的操作" }, { status: 400 });
  if (!token || token.length > 1024 || /\s/.test(token)) {
    return NextResponse.json({ error: "權杖格式不對" }, { status: 400 });
  }

  if (action === "profile") {
    const result = await graphGet("/v1.0/me", { fields: PROFILE_FIELDS, access_token: token });
    if (!result.ok) return NextResponse.json({ error: result.message }, { status: result.status });
    return NextResponse.json({ profile: result.data });
  }

  if (action === "posts") {
    const rawLimit = Number(body?.limit);
    const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, Math.round(rawLimit))) : 25;
    const result = await graphGet("/v1.0/me/threads", {
      fields: POST_FIELDS,
      limit: String(limit),
      access_token: token,
    });
    if (!result.ok) return NextResponse.json({ error: result.message }, { status: result.status });
    const posts = Array.isArray(result.data.data) ? result.data.data : [];
    return NextResponse.json({ posts });
  }

  const result = await graphGet("/refresh_access_token", {
    grant_type: "th_refresh_token",
    access_token: token,
  });
  if (!result.ok) return NextResponse.json({ error: result.message }, { status: result.status });
  const accessToken = typeof result.data.access_token === "string" ? result.data.access_token : "";
  const expiresIn = typeof result.data.expires_in === "number" ? result.data.expires_in : 0;
  if (!accessToken) return NextResponse.json({ error: "延長權杖失敗" }, { status: 502 });
  return NextResponse.json({ accessToken, expiresIn });
}
