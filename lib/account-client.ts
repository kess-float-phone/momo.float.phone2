import { kvGet, kvRemove, kvSet, registerKvMigration } from "./kv-db";

// 當前登入賬號 ID 的本地副本。有些同步程式碼（提示片語裝、橋同步的快取判定）取不到
// React context 也等不了 /api/auth/me，但又必須按賬號隔離快取——同一臺裝置換賬號
// 後若繼續複用上一個賬號的憑據快取，會把郵件發到上一個賬號的收件箱。
const ACTIVE_ACCOUNT_ID_KEY = "ai_phone_active_account_id_v1";
registerKvMigration(ACTIVE_ACCOUNT_ID_KEY);

/** 賬號解析成功/登出時由 account-gate 維護；自部署模式下固定是 local_user。 */
export function saveActiveAccountId(accountId: string): void {
  try {
    if (accountId) kvSet(ACTIVE_ACCOUNT_ID_KEY, accountId);
    else kvRemove(ACTIVE_ACCOUNT_ID_KEY);
  } catch { /* 寫不進去只會讓按賬號隔離的快取失效，不影響主流程 */ }
}

/** 讀不到就返回空串——呼叫方一律按「與快取不匹配」處理，寧可多取一次也不復用。 */
export function loadActiveAccountId(): string {
  try {
    return kvGet(ACTIVE_ACCOUNT_ID_KEY) || "";
  } catch {
    return "";
  }
}

export type AccountProfile = {
  id: string;
  username: string;
  displayName: string;
  status: "active" | "disabled";
  createdAt?: string;
  updatedAt?: string;
};

type AccountResponse = {
  ok?: boolean;
  account?: AccountProfile | null;
  error?: string;
};

/** 網路層失敗（超時/斷連）時返回的哨兵錯誤碼——呼叫方據此走"重試"而非"登出"。 */
export const ACCOUNT_NETWORK_ERROR = "__network__";

// 切換網路（WiFi↔流量）後瀏覽器可能複用已死的舊連線，無超時的 fetch 會掛起
// 幾十秒以上，頁面卡在"正在校驗賬號"。統一加超時。
async function fetchWithTimeout(input: RequestInfo, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchCurrentAccount(): Promise<AccountResponse> {
  let response: Response;
  try {
    response = await fetchWithTimeout("/api/auth/me", {
      method: "GET",
      credentials: "include",
      cache: "no-store",
    }, 10000);
  } catch {
    return { ok: false, account: null, error: ACCOUNT_NETWORK_ERROR };
  }
  const data = await response.json().catch(() => ({})) as AccountResponse;
  if (!response.ok) return { ok: false, account: null, error: data.error || "帳號狀態讀取失敗。" };
  return { ok: true, account: data.account ?? null };
}

export async function loginAccount(input: {
  username: string;
  password: string;
  activationCode?: string;
}): Promise<AccountResponse> {
  const response = await fetch("/api/auth/login", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = await response.json().catch(() => ({})) as AccountResponse;
  if (!response.ok || !data.ok) return { ok: false, account: null, error: data.error || "登入失敗。" };
  return { ok: true, account: data.account ?? null };
}

export async function changeAccountPassword(input: {
  oldPassword: string;
  newPassword: string;
}): Promise<{ ok: boolean; error?: string }> {
  const response = await fetch("/api/auth/change-password", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  }).catch(() => null);
  if (!response) return { ok: false, error: "網路異常，請稍後再試。" };
  const data = await response.json().catch(() => ({})) as { ok?: boolean; error?: string };
  if (!response.ok || !data.ok) return { ok: false, error: data.error || "修改失敗。" };
  return { ok: true };
}

export async function logoutAccount(): Promise<void> {
  // 先清賬號標識：按賬號隔離的快取（橋代發令牌、郵件通道就緒）據此失效，
  // 換賬號後不會複用上一個賬號的憑據。
  saveActiveAccountId("");
  await fetch("/api/auth/logout", {
    method: "POST",
    credentials: "include",
  }).catch(() => undefined);
}
