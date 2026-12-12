// 管理員鑑權：雙通道。
// ① 賬號通道：app_users.role = 'admin'（moderation-supabase.sql 加的列）——
//    role 列單獨查詢、查詢失敗視為非管理員，保證未跑遷移的老庫不受影響。
// ② 站長金鑰通道：x-app-market-admin-key / x-verify-admin-key 請求頭，
//    與應用市場稽核介面共用同一對環境變數，作為沒有賬號體系時的兜底。

import nodeCrypto from "node:crypto";

import { getCurrentAccount, type AppAccount } from "./account-auth";
import { encodeSupabaseFilter, supabaseRestFetch } from "./supabase-rest";

export type ModeratorContext = {
  account: AppAccount | null;
  viaKey: boolean;
  /** 展示用身份：賬號名或「站長金鑰」 */
  actorLabel: string;
};

export function hasAdminKey(request: Request): boolean {
  const expected = (process.env.APP_MARKET_ADMIN_KEY || process.env.VERIFY_ADMIN_KEY || "").trim();
  if (!expected) return false;
  const provided = (
    request.headers.get("x-app-market-admin-key")
    || request.headers.get("x-verify-admin-key")
    || ""
  ).trim();
  if (!provided) return false;
  const hash = (value: string) => nodeCrypto.createHash("sha256").update(value).digest();
  return nodeCrypto.timingSafeEqual(hash(provided), hash(expected));
}

export async function isAdminAccount(account: AppAccount | null): Promise<boolean> {
  if (!account || account.status === "disabled") return false;
  const result = await supabaseRestFetch<{ role?: string | null }[]>(
    `app_users?id=eq.${encodeSupabaseFilter(account.id)}&select=role&limit=1`,
  ).catch(() => null);
  if (!result || !result.ok) return false; // role 列不存在（未遷移）→ 非管理員
  return result.data[0]?.role === "admin";
}

/** 返回管理員上下文；非管理員返回 null。 */
export async function getModeratorContext(request: Request): Promise<ModeratorContext | null> {
  const account = await getCurrentAccount(request).catch(() => null);
  if (account && await isAdminAccount(account)) {
    return { account, viaKey: false, actorLabel: account.displayName || account.username };
  }
  if (hasAdminKey(request)) {
    return { account, viaKey: true, actorLabel: "站長金鑰" };
  }
  return null;
}
