import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";

// Supabase 管理 API 代理：api.supabase.com 不對第三方站點返回 CORS 放行頭，
// 瀏覽器直連會被攔，與微信/推送的一鍵部署走服務端轉發是同一原因。
// Access Token 與取回的 service_role key 均只在本次請求中透傳，不儲存、不記錄。

export const runtime = "nodejs";

const MANAGEMENT_API = "https://api.supabase.com/v1";
const MAX_ERROR_DETAIL_LENGTH = 600;

type AdminPayload = {
  action?: string;
  token?: string;
  projectRef?: string;
  organizationSlug?: string;
  regionCode?: string;
  sql?: string;
};

function cleanToken(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function cleanProjectRef(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  return /^[a-z0-9]{16,24}$/.test(raw) ? raw : "";
}

function cleanOrganizationSlug(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  return /^[a-z0-9][a-z0-9_-]{1,79}$/.test(raw) ? raw : "";
}

function cleanRegionCode(value: unknown): "americas" | "emea" | "apac" {
  return value === "americas" || value === "emea" || value === "apac" ? value : "apac";
}

function safeErrorText(value: string): string {
  return value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\bsbp_[a-z0-9_-]{8,}\b/gi, "sbp_[已隱藏]")
    .replace(/\bsb_secret_[a-z0-9_-]{8,}\b/gi, "sb_secret_[已隱藏]")
    .replace(/\beyJ[a-z0-9_-]*\.[a-z0-9_-]+\.[a-z0-9_-]+\b/gi, "[JWT 已隱藏]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_ERROR_DETAIL_LENGTH);
}

function detailFromUnknown(value: unknown): string {
  if (typeof value === "string") return safeErrorText(value);
  if (Array.isArray(value)) {
    return safeErrorText(value.map(detailFromUnknown).filter(Boolean).join("；"));
  }
  if (!value || typeof value !== "object") return "";

  const data = value as Record<string, unknown>;
  const keys = ["message", "error_description", "error", "detail", "details", "hint", "msg", "code"];
  const details = keys.map(key => detailFromUnknown(data[key])).filter(Boolean);
  return safeErrorText([...new Set(details)].join("；"));
}

async function upstreamMessage(response: Response, operation: string): Promise<string> {
  const raw = await response.text().catch(() => "");
  let parsed: unknown;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = null;
  }
  const detail = detailFromUnknown(parsed) || safeErrorText(raw);

  let guidance: string;
  if (response.status === 401) {
    guidance = "Supabase 未接受這個 Access Token。請確認貼上的是令牌頁生成的完整 Token，且令牌尚未過期。";
  } else if (response.status === 403) {
    guidance = `Access Token 已被識別，但缺少“${operation}”所需許可權。請檢查令牌的組織/專案範圍與授權許可權。`;
  } else if (response.status === 429) {
    guidance = "Supabase 請求過於頻繁，請稍候一分鐘再試。";
  } else if (response.status >= 500) {
    guidance = "Supabase 管理服務暫時異常，請稍後再試。";
  } else {
    guidance = `Supabase 未能完成“${operation}”。`;
  }

  return [
    guidance,
    `失敗步驟：${operation}（HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}）`,
    detail ? `Supabase 原始提示：${detail}` : "Supabase 沒有返回更多錯誤資訊。",
  ].join("\n");
}

async function managementFetch(token: string, path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${MANAGEMENT_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });
}

async function handleOrganizations(token: string): Promise<NextResponse> {
  const response = await managementFetch(token, "/organizations");
  if (!response.ok) {
    return NextResponse.json({ ok: false, error: await upstreamMessage(response, "讀取組織列表") }, { status: response.status });
  }
  const data = await response.json() as Array<{ id?: unknown; slug?: unknown; name?: unknown }>;
  const organizations = (Array.isArray(data) ? data : [])
    .map((item) => ({
      id: typeof item.id === "string" ? item.id : "",
      slug: typeof item.slug === "string" ? item.slug : "",
      name: typeof item.name === "string" ? item.name : "",
    }))
    .filter((item) => item.slug);
  return NextResponse.json({ ok: true, organizations });
}

async function handleCreateProject(
  token: string,
  organizationSlug: string,
  regionCode: "americas" | "emea" | "apac",
): Promise<NextResponse> {
  // 只為建立請求生成一次，既不返回瀏覽器也不持久化。應用後續通過專案金鑰工作，
  // 使用者若需要直連資料庫，可在自己的 Supabase Dashboard 中重設資料庫密碼。
  const dbPass = `${randomBytes(36).toString("base64url")}Aa1!`;
  const response = await managementFetch(token, "/projects", {
    method: "POST",
    body: JSON.stringify({
      name: "AI Phone Personal Cloud",
      organization_slug: organizationSlug,
      db_pass: dbPass,
      region_selection: { type: "smartGroup", code: regionCode },
    }),
  });
  if (!response.ok) {
    return NextResponse.json({ ok: false, error: await upstreamMessage(response, "建立個人雲專案") }, { status: response.status });
  }
  const data = await response.json() as { id?: unknown; ref?: unknown; status?: unknown };
  const projectRef = typeof data.ref === "string" ? data.ref : typeof data.id === "string" ? data.id : "";
  if (!cleanProjectRef(projectRef)) {
    return NextResponse.json({ ok: false, error: "Supabase 已建立專案，但沒有返回有效的專案標識。" }, { status: 502 });
  }
  return NextResponse.json({
    ok: true,
    projectRef,
    status: typeof data.status === "string" ? data.status : "",
  });
}

async function handleProjectStatus(token: string, projectRef: string): Promise<NextResponse> {
  const response = await managementFetch(token, `/projects/${projectRef}`);
  if (!response.ok) {
    return NextResponse.json({ ok: false, error: await upstreamMessage(response, "查詢個人雲專案狀態") }, { status: response.status });
  }
  const data = await response.json() as { status?: unknown };
  return NextResponse.json({ ok: true, status: typeof data.status === "string" ? data.status : "" });
}

async function handleAssertDedicatedProject(token: string, projectRef: string): Promise<NextResponse> {
  const response = await managementFetch(token, `/projects/${projectRef}/database/query`, {
    method: "POST",
    body: JSON.stringify({
      query: `select case
        when to_regclass('public.ai_phone_cloud_meta') is not null then 'personal-cloud-safe-v2'
        when not exists (
          select 1 from pg_class c
          join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind in ('r', 'p')
            and c.relname <> all (array[
              'push_server_config', 'push_subscriptions', 'push_jobs', 'push_outbox',
              'push_shortcut_commands', 'push_bridge_config', 'push_bridge_snapshots',
              'push_screen_sessions', 'push_screen_threads'
            ])
        ) then 'personal-cloud-safe-v2'
        else 'shared-project-blocked'
      end as deployment_guard`,
      read_only: true,
    }),
  });
  if (!response.ok) {
    return NextResponse.json({ ok: false, error: await upstreamMessage(response, "檢查目標資料庫") }, { status: response.status });
  }
  const rows = await response.json().catch(() => null) as Array<{ deployment_guard?: unknown }> | null;
  const guard = Array.isArray(rows) && typeof rows[0]?.deployment_guard === "string"
    ? rows[0].deployment_guard
    : "";
  if (guard === "shared-project-blocked") {
    return NextResponse.json(
      { ok: false, error: "檢測到該專案包含其他業務表，已中止個人雲部署。請使用新建的獨立 Supabase 專案。" },
      { status: 409 },
    );
  }
  if (guard !== "personal-cloud-safe-v2") {
    return NextResponse.json({ ok: false, error: "無法確認目標專案為獨立個人雲，已中止部署。" }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}

async function handleApiKeys(token: string, projectRef: string): Promise<NextResponse> {
  const response = await managementFetch(token, `/projects/${projectRef}/api-keys?reveal=true`);
  if (!response.ok) {
    return NextResponse.json({ ok: false, error: await upstreamMessage(response, "讀取專案金鑰") }, { status: response.status });
  }
  const data = await response.json() as Array<{ name?: unknown; api_key?: unknown; type?: unknown }>;
  const rows = Array.isArray(data) ? data : [];
  const pick = (predicate: (row: { name?: unknown; type?: unknown }) => boolean): string => {
    const row = rows.find((item) => predicate(item) && typeof item.api_key === "string" && item.api_key.trim());
    return row && typeof row.api_key === "string" ? row.api_key.trim() : "";
  };
  // 舊版專案返回 name=service_role 的 JWT key；新版金鑰體系是 type=secret 的 sb_secret_ key。
  const serviceRoleKey = pick((row) => row.name === "service_role") || pick((row) => row.type === "secret");
  if (!serviceRoleKey) {
    return NextResponse.json(
      { ok: false, error: "該專案沒有可用的 service_role/secret key，請改用手動填寫。" },
      { status: 404 },
    );
  }
  return NextResponse.json({ ok: true, serviceRoleKey });
}

async function handleRunSql(token: string, projectRef: string, sql: string): Promise<NextResponse> {
  const response = await managementFetch(token, `/projects/${projectRef}/database/query`, {
    method: "POST",
    body: JSON.stringify({ query: sql, read_only: false }),
  });
  if (!response.ok) {
    return NextResponse.json({ ok: false, error: await upstreamMessage(response, "執行個人雲初始化 SQL") }, { status: response.status });
  }
  return NextResponse.json({ ok: true });
}

export async function POST(request: Request): Promise<NextResponse> {
  let payload: AdminPayload;
  try {
    payload = await request.json() as AdminPayload;
  } catch {
    return NextResponse.json({ ok: false, error: "請求體不是合法 JSON。" }, { status: 400 });
  }

  const token = cleanToken(payload.token);
  if (!token) return NextResponse.json({ ok: false, error: "缺少 Access Token。" }, { status: 400 });

  try {
    if (payload.action === "organizations") return await handleOrganizations(token);
    if (payload.action === "create_project") {
      const organizationSlug = cleanOrganizationSlug(payload.organizationSlug);
      if (!organizationSlug) return NextResponse.json({ ok: false, error: "組織標識不合法。" }, { status: 400 });
      return await handleCreateProject(token, organizationSlug, cleanRegionCode(payload.regionCode));
    }

    const projectRef = cleanProjectRef(payload.projectRef);
    if (!projectRef) return NextResponse.json({ ok: false, error: "專案標識不合法。" }, { status: 400 });

    if (payload.action === "project_status") return await handleProjectStatus(token, projectRef);
    if (payload.action === "assert_dedicated_project") return await handleAssertDedicatedProject(token, projectRef);
    if (payload.action === "api_keys") return await handleApiKeys(token, projectRef);
    if (payload.action === "run_sql") {
      const sql = typeof payload.sql === "string" ? payload.sql : "";
      if (!sql.trim()) return NextResponse.json({ ok: false, error: "缺少要執行的 SQL。" }, { status: 400 });
      if (sql.length > 100_000) return NextResponse.json({ ok: false, error: "SQL 過長。" }, { status: 400 });
      return await handleRunSql(token, projectRef, sql);
    }
    return NextResponse.json({ ok: false, error: "未知操作。" }, { status: 400 });
  } catch (error) {
    const detail = safeErrorText(error instanceof Error ? error.message : String(error));
    return NextResponse.json({
      ok: false,
      error: [
        "暫時無法連線 Supabase 管理介面，請檢查網路後重試。",
        detail ? `本地連線提示：${detail}` : "沒有可用的連線錯誤詳情。",
      ].join("\n"),
    }, { status: 502 });
  }
}
