import {
  isCloudBackupConfigured,
  loadCloudBackupConfig,
  normalizeBackupUrl,
} from "./cloud-backup/config";
import { kvGet, kvRemove, kvSet, registerKvMigration } from "./kv-db";

const PERSONAL_PUSH_STATE_KEY = "personal_push_cloud_state_v1";
// 與 push-client 的賬號訂閱門控同一鍵；部署完成到獨立訂閱寫入前必須保持關閉，
// 即使使用者中途關頁也不會把任務發到一個尚無訂閱的個人專案。
const PUSH_SUBSCRIPTION_GATE_KEY = "push_account_subscribed_v1";
export const PERSONAL_PUSH_GATEWAY_SLUG = "ai-phone-push";
export const PERSONAL_PUSH_GENERATE_SLUG = "push-generate";
export const PERSONAL_PUSH_SW_SCOPE = "/personal-push/";
export const PERSONAL_PUSH_SCHEMA_VERSION = 3;

registerKvMigration(PERSONAL_PUSH_STATE_KEY);

export type PersonalPushCloudState = {
  enabled: boolean;
  projectRef: string;
  url: string;
  deployedAt: string;
  healthStatus: "ready" | "pending";
  schemaVersion: number;
  healthError?: string;
};

function projectRefFromUrl(value: string): string {
  try {
    return new URL(normalizeBackupUrl(value)).hostname.split(".")[0] || "";
  } catch {
    return "";
  }
}

export function loadPersonalPushCloudState(): PersonalPushCloudState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = kvGet(PERSONAL_PUSH_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersonalPushCloudState>;
    const url = normalizeBackupUrl(typeof parsed.url === "string" ? parsed.url : "");
    const projectRef = typeof parsed.projectRef === "string" ? parsed.projectRef : "";
    if (parsed.enabled !== true || !url || !projectRef) return null;
    return {
      enabled: true,
      projectRef,
      url,
      deployedAt: typeof parsed.deployedAt === "string" ? parsed.deployedAt : "",
      // 舊版本只會在健康檢查通過後寫入狀態，因此向後相容時視為 ready。
      healthStatus: parsed.healthStatus === "pending" ? "pending" : "ready",
      schemaVersion: Number.isSafeInteger(parsed.schemaVersion) ? Number(parsed.schemaVersion) : 2,
      healthError: typeof parsed.healthError === "string" ? parsed.healthError : undefined,
    };
  } catch {
    return null;
  }
}

/** 螢幕速聊只允許進入帶連續會話/原子寫入結構的最新版個人雲。 */
export function isPersonalScreenChatCloudReady(): boolean {
  const state = loadPersonalPushCloudState();
  return Boolean(
    isPersonalPushCloudActive()
    && state?.healthStatus === "ready"
    && state.schemaVersion >= PERSONAL_PUSH_SCHEMA_VERSION,
  );
}

/** 只有部署記錄和當前雲備份仍指向同一個專案時才啟用，防止換專案後誤發資料。 */
export function isPersonalPushCloudActive(): boolean {
  const state = loadPersonalPushCloudState();
  const backup = loadCloudBackupConfig();
  return Boolean(
    state
    && isCloudBackupConfigured(backup)
    && state.projectRef === projectRefFromUrl(backup.url)
    && state.url === normalizeBackupUrl(backup.url),
  );
}

export function disablePersonalPushCloud(): void {
  if (typeof window === "undefined") return;
  kvRemove(PERSONAL_PUSH_STATE_KEY);
}

function requirePersonalPushConfig() {
  const backup = loadCloudBackupConfig();
  const state = loadPersonalPushCloudState();
  if (!state || !isCloudBackupConfigured(backup) || !isPersonalPushCloudActive()) {
    throw new Error("個人離線推送尚未部署，或 Supabase 專案已經變更。");
  }
  return { backup, state };
}

export async function personalPushFetch(
  action: string,
  init: RequestInit = {},
  params?: Record<string, string>,
): Promise<Response> {
  const { backup, state } = requirePersonalPushConfig();
  const headers = new Headers(init.headers);
  headers.set("x-ai-phone-service-key", backup.key.trim());
  headers.set("x-ai-phone-origin", typeof window !== "undefined" ? window.location.origin : "");
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const query = new URLSearchParams({ action, ...(params || {}) });
  return fetch(`${state.url}/functions/v1/${PERSONAL_PUSH_GATEWAY_SLUG}?${query.toString()}`, {
    ...init,
    headers,
    cache: "no-store",
  });
}

/** 閘道器沒有的查詢：直接讀使用者自己資料庫裡的表。讀不到回 null */
export async function readPersonalPushTable<T>(path: string): Promise<T[] | null> {
  try {
    const { backup, state } = requirePersonalPushConfig();
    const key = backup.key.trim();
    const response = await fetch(`${state.url}/rest/v1/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}` }, cache: "no-store" });
    const rows: unknown = response.ok ? await response.json() : null;
    return Array.isArray(rows) ? rows as T[] : null;
  } catch {
    return null;
  }
}

/** 預約流量在個人雲啟用後直達使用者 Supabase；未啟用時保持原有站點通道。 */
/** 線上開關個人云的每分鐘任務掃描（閘道器函式直連資料庫執行 cron 開關）。 */
export async function setPersonalPushCloudScheduled(enabled: boolean): Promise<void> {
  const res = await personalPushFetch("schedule", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enable: enabled }),
  });
  const data = await res.json().catch(() => null) as { ok?: boolean; error?: string } | null;
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || `雲端函式返回 HTTP ${res.status}（舊版函式不支援線上開關，請到雲服務部署裡重新部署離線推送）`);
  }
}

export function pushJobsFetch(init: RequestInit): Promise<Response> {
  if (isPersonalPushCloudActive()) return personalPushFetch("jobs", init);
  return fetch("/api/push/jobs", { ...init, credentials: "include" });
}

function wait(ms: number): Promise<void> {
  return new Promise(resolve => window.setTimeout(resolve, ms));
}

function isTransientHealthFailure(response: Response | null): boolean {
  return response === null || [404, 502, 503, 504].includes(response.status);
}

function savePersonalPushState(state: PersonalPushCloudState): void {
  kvSet(PERSONAL_PUSH_STATE_KEY, JSON.stringify(state));
  // 一旦管理介面確認個人函式已部署，立即關閉共享任務門控。即使健康檢查尚在傳播，
  // 也只允許等待個人雲，絕不把任務重新送回 Netlify。
  kvSet(PUSH_SUBSCRIPTION_GATE_KEY, JSON.stringify({ subscribed: false, checkedAt: Date.now() }));
}

async function waitForPersonalPushHealth(
  url: string,
  serviceKey: string,
): Promise<{ ready: boolean; error?: string }> {
  const delays = [0, 1_500, 3_000, 5_000, 8_000];
  let lastError = "雲端函式仍在等待 Supabase 邊緣節點生效。";
  for (const delayMs of delays) {
    if (delayMs > 0) await wait(delayMs);
    const health = await fetch(`${url}/functions/v1/${PERSONAL_PUSH_GATEWAY_SLUG}?action=health`, {
      headers: {
        "x-ai-phone-service-key": serviceKey,
        "x-ai-phone-origin": window.location.origin,
      },
      cache: "no-store",
    }).catch(() => null);
    const data = health ? await health.json().catch(() => ({})) as {
      ok?: boolean;
      error?: string;
      schemaVersion?: number;
      capabilities?: string[];
    } : null;
    if (
      health?.ok
      && data?.ok === true
      && Number(data.schemaVersion) >= PERSONAL_PUSH_SCHEMA_VERSION
      && data.capabilities?.includes("screen-chat-continuous")
    ) return { ready: true };
    if (health?.ok && data?.ok === true) {
      lastError = "個人雲版本較舊，請重新部署後再啟用螢幕速聊。";
      return { ready: false, error: lastError };
    }
    lastError = data?.error || (health ? `健康檢查返回 HTTP ${health.status}` : "暫時無法連線個人雲端函式");
    // 無效金鑰、資料庫許可權等確定性錯誤無需等待 17 秒後重復報錯。
    if (!isTransientHealthFailure(health)) return { ready: false, error: lastError };
  }
  return { ready: false, error: lastError };
}

export type PersonalPushConnectOutcome =
  | { status: "connected"; note?: string }
  | { status: "absent"; error?: string };

/**
 * 換裝置重連：不重新部署、不需要 Access Token。
 * 用當前雲備份配置（URL + service_role key）打一次既有閘道器函式的健康檢查，
 * 通過就地恢復本機部署狀態；函式不存在（404）或探測失敗則維持未部署。
 * 舊版函式也接：基礎離線推送可用，schemaVersion 如實記錄，螢幕速聊等
 * 新能力仍由 isPersonalScreenChatCloudReady 按版本關著，提示使用者升級部署。
 */
export async function connectPersonalPushCloud(): Promise<PersonalPushConnectOutcome> {
  const backup = loadCloudBackupConfig();
  if (!isCloudBackupConfigured(backup)) {
    throw new Error("請先填寫並測試 Supabase 地址與 service_role key。");
  }
  const url = normalizeBackupUrl(backup.url);
  const projectRef = projectRefFromUrl(url);
  if (!projectRef) throw new Error("無法從 Supabase URL 解析專案標識。");

  const res = await fetch(`${url}/functions/v1/${PERSONAL_PUSH_GATEWAY_SLUG}?action=health`, {
    headers: {
      "x-ai-phone-service-key": backup.key.trim(),
      "x-ai-phone-origin": window.location.origin,
    },
    cache: "no-store",
  }).catch(() => null);
  if (!res) return { status: "absent", error: "無法連線 Supabase 雲端函式" };
  if (res.status === 404) return { status: "absent" };
  const data = await res.json().catch(() => ({})) as {
    ok?: boolean;
    error?: string;
    schemaVersion?: number;
    capabilities?: string[];
  };
  if (!(res.ok && data?.ok === true)) {
    return { status: "absent", error: data?.error || `健康檢查返回 HTTP ${res.status}` };
  }

  const reported = Number(data.schemaVersion);
  const upToDate = reported >= PERSONAL_PUSH_SCHEMA_VERSION
    && Boolean(data.capabilities?.includes("screen-chat-continuous"));
  savePersonalPushState({
    enabled: true,
    projectRef,
    url,
    deployedAt: new Date().toISOString(),
    healthStatus: "ready",
    // 版本號如實記錄；報了新版本號但缺能力標記的異常情況按舊版收，
    // 免得螢幕速聊被誤放行
    schemaVersion: upToDate
      ? reported
      : Math.min(Number.isSafeInteger(reported) ? reported : 2, PERSONAL_PUSH_SCHEMA_VERSION - 1),
  });
  return {
    status: "connected",
    note: upToDate ? undefined : "雲端函式版本較舊：基礎離線推送可用，螢幕速聊等新能力需重新部署升級（雲端資料不受影響）。",
  };
}

export async function deployPersonalPushCloud(accessToken: string): Promise<PersonalPushCloudState> {
  const backup = loadCloudBackupConfig();
  if (!isCloudBackupConfigured(backup)) {
    throw new Error("請先在資料管理裡設定並測試 Supabase 雲端備份。");
  }
  const token = accessToken.trim();
  if (!token) throw new Error("請先貼上 Supabase Access Token。");
  const url = normalizeBackupUrl(backup.url);
  const projectRef = projectRefFromUrl(url);
  if (!projectRef) throw new Error("無法從 Supabase URL 解析專案標識。");

  const [gatewayRes, generateRes, resultRes, bridgeRes, screenRes, schemaRes] = await Promise.all([
    fetch("/ai-phone-push/gateway.mjs", { cache: "no-store" }),
    fetch("/ai-phone-push/push-generate.mjs", { cache: "no-store" }),
    fetch("/ai-phone-push/push-shortcut-result.mjs", { cache: "no-store" }),
    fetch("/ai-phone-push/push-bridge.mjs", { cache: "no-store" }),
    fetch("/ai-phone-push/screen-chat.mjs", { cache: "no-store" }),
    fetch("/ai-phone-push/schema.sql", { cache: "no-store" }),
  ]);
  if (!gatewayRes.ok || !generateRes.ok || !resultRes.ok || !bridgeRes.ok || !screenRes.ok || !schemaRes.ok) {
    throw new Error("取得離線推送部署包失敗，請重新整理頁面後重試。");
  }
  const [gatewayCode, generateCode, resultCode, bridgeCode, screenChatCode, schemaSql] = await Promise.all([
    gatewayRes.text(), generateRes.text(), resultRes.text(), bridgeRes.text(), screenRes.text(), schemaRes.text(),
  ]);

  let response: Response;
  try {
    response = await fetch("/api/push/deploy-personal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectRef, token, gatewayCode, generateCode, resultCode, bridgeCode, screenChatCode, schemaSql }),
    });
  } catch {
    throw new Error("連不上網站部署介面，請檢查網路後重試。");
  }

  const result = await response.json().catch(() => ({})) as {
    ok?: boolean;
    error?: string;
    step?: string;
  };
  if (!response.ok || !result.ok) {
    const prefix = result.step ? `${result.step}：` : "";
    throw new Error(`${prefix}${result.error || `部署失敗（HTTP ${response.status}）`}`);
  }

  // 管理介面已確認兩個函式和 SQL 部署完成：先鎖定個人雲，再等待邊緣節點傳播。
  // 健康檢查失敗只會進入 pending，絕不刪除狀態或回退本站共享介面。
  let state: PersonalPushCloudState = {
    enabled: true,
    projectRef,
    url,
    deployedAt: new Date().toISOString(),
    healthStatus: "pending",
    schemaVersion: PERSONAL_PUSH_SCHEMA_VERSION,
  };
  savePersonalPushState(state);
  const health = await waitForPersonalPushHealth(url, backup.key.trim());
  state = {
    ...state,
    healthStatus: health.ready ? "ready" : "pending",
    schemaVersion: PERSONAL_PUSH_SCHEMA_VERSION,
    healthError: health.ready ? undefined : health.error,
  };
  savePersonalPushState(state);
  return state;
}
