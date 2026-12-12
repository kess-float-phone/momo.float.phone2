// 服務端 Web Push：VAPID 金鑰自舉 + 面向賬號的推送傳送。
// 金鑰存 push_server_config 表（首次呼叫自動生成），訂閱存 push_subscriptions。

import { randomBytes } from "node:crypto";

import webpush from "web-push";

import { encodeSupabaseFilter, getSupabaseServerConfig, supabaseRestFetch } from "./supabase-rest";

type VapidKeys = { publicKey: string; privateKey: string };

type VapidConfigRow = {
  vapid_public_key: string;
  vapid_private_key: string;
  cron_secret?: string | null;
  payload_key?: string | null;
};

type PushSubscriptionRow = {
  endpoint: string;
  p256dh: string;
  auth: string;
};

export type PushMessage = {
  title: string;
  body: string;
  tag?: string;
  url?: string;
  type?: "shortcut_command";
  commandId?: string;
  ttl?: number;
};

export type PushSendResult = {
  sent: number;
  total: number;
  errors: string[];
};

// 安卓殼（FloatShell App）註冊的合成訂閱端點字首：不能走 Web Push，
// 改由 Supabase Realtime 廣播送達殼內長連線（PushService）。
const SHELL_ENDPOINT_PREFIX = "shell:";

/** 向安卓殼的個人頻道 shellpush:<userId> 廣播一條通知（盡力而為）。 */
export async function broadcastShellNotify(
  userId: string,
  message: { title: string; body: string; url?: string },
): Promise<boolean> {
  const config = getSupabaseServerConfig();
  if (!config) return false;
  try {
    const response = await fetch(`${config.url}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: {
        apikey: config.key,
        Authorization: `Bearer ${config.key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messages: [{
          topic: `shellpush:${userId}`,
          event: "notify",
          payload: { title: message.title, body: message.body, url: message.url || "/" },
        }],
      }),
      cache: "no-store",
    });
    await response.text().catch(() => undefined);
    return response.ok;
  } catch {
    return false;
  }
}

/** VAPID subject 必須是 https: 或 mailto:。本地 http 環境回退到 mailto。 */
export function resolvePushSubject(requestUrl: string): string {
  try {
    const origin = new URL(requestUrl).origin;
    if (origin.startsWith("https://")) return origin;
  } catch {
    // fall through
  }
  return "mailto:push@ai-virtual-phone.local";
}

export async function getOrCreateVapidConfig(): Promise<VapidKeys> {
  const select = "push_server_config?id=eq.main&select=vapid_public_key,vapid_private_key,cron_secret,payload_key&limit=1";
  const existing = await supabaseRestFetch<VapidConfigRow[]>(select);
  if (!existing.ok) throw new Error(existing.error);
  if (existing.data[0]) {
    // 老行補齊 cron_secret / payload_key
    const patch: Record<string, string> = {};
    if (!existing.data[0].cron_secret) patch.cron_secret = randomBytes(24).toString("hex");
    if (!existing.data[0].payload_key) patch.payload_key = randomBytes(32).toString("hex");
    if (Object.keys(patch).length > 0) {
      await supabaseRestFetch("push_server_config?id=eq.main", {
        method: "PATCH",
        body: JSON.stringify(patch),
      }).catch(() => undefined);
    }
    return { publicKey: existing.data[0].vapid_public_key, privateKey: existing.data[0].vapid_private_key };
  }

  const keys = webpush.generateVAPIDKeys();
  const insert = await supabaseRestFetch("push_server_config", {
    method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates" },
    body: JSON.stringify([{
      id: "main",
      vapid_public_key: keys.publicKey,
      vapid_private_key: keys.privateKey,
      cron_secret: randomBytes(24).toString("hex"),
      payload_key: randomBytes(32).toString("hex"),
    }]),
  });
  if (!insert.ok) throw new Error(insert.error);

  // 併發自舉時可能有另一例項先寫入——以表裡的最終行為準。
  const again = await supabaseRestFetch<VapidConfigRow[]>(select);
  if (!again.ok) throw new Error(again.error);
  if (again.data[0]) {
    return { publicKey: again.data[0].vapid_public_key, privateKey: again.data[0].vapid_private_key };
  }
  return keys;
}

/** 快照加解密金鑰：存表共享，Next 路由與 Edge Function 從同一來源讀取，
 *  徹底避免兩端環境變數 service key 不一致導致的解密失敗。 */
export async function getOrCreatePushPayloadKey(): Promise<string> {
  const select = "push_server_config?id=eq.main&select=payload_key&limit=1";
  const existing = await supabaseRestFetch<{ payload_key?: string | null }[]>(select);
  if (!existing.ok) throw new Error(existing.error);
  if (existing.data[0]?.payload_key) return existing.data[0].payload_key;
  // 行不存在或列為空：走 VAPID 自舉順帶補齊，再讀一次
  await getOrCreateVapidConfig();
  const again = await supabaseRestFetch<{ payload_key?: string | null }[]>(select);
  if (!again.ok) throw new Error(again.error);
  const key = again.data[0]?.payload_key;
  if (!key) throw new Error("payload_key bootstrap failed");
  return key;
}

/** 給某個賬號的所有訂閱裝置發一條推送。404/410 的失效訂閱順手清掉。 */
export async function sendPushToUser(
  userId: string,
  message: PushMessage,
  subject: string,
): Promise<PushSendResult> {
  const vapid = await getOrCreateVapidConfig();
  const subs = await supabaseRestFetch<PushSubscriptionRow[]>(
    `push_subscriptions?user_id=eq.${encodeSupabaseFilter(userId)}&select=endpoint,p256dh,auth`,
  );
  if (!subs.ok) throw new Error(subs.error);

  const navigate = (() => {
    if (message.url) {
      try {
        return new URL(message.url, subject.startsWith("https://") ? subject : undefined).toString();
      } catch {
        // Keep the supplied value for legacy service-worker handling.
        return message.url;
      }
    }
    return subject.startsWith("https://") ? subject : "/";
  })();
  const assetOrigin = (() => {
    try {
      return new URL(navigate).origin;
    } catch {
      return "";
    }
  })();
  // Declarative Web Push lets current Safari navigate notifications without
  // relying on WebKit's inconsistent notificationclick/openWindow handling.
  // Older browsers receive the same JSON in the service worker, which parses
  // this shape and displays an imperative fallback notification.
  const payload = JSON.stringify({
    web_push: 8030,
    notification: {
      title: message.title,
      body: message.body,
      navigate,
      tag: message.tag,
      icon: assetOrigin ? `${assetOrigin}/icon-192.png` : undefined,
      badge: assetOrigin ? `${assetOrigin}/icon-192.png` : undefined,
      silent: false,
      mutable: false,
      data: {
        url: navigate,
        type: message.type || "",
        commandId: message.commandId || "",
      },
    },
  });
  const result: PushSendResult = { sent: 0, total: subs.data.length, errors: [] };

  const shellSubs = subs.data.filter(sub => sub.endpoint.startsWith(SHELL_ENDPOINT_PREFIX));
  const webSubs = subs.data.filter(sub => !sub.endpoint.startsWith(SHELL_ENDPOINT_PREFIX));
  if (shellSubs.length > 0) {
    const ok = await broadcastShellNotify(userId, { title: message.title, body: message.body, url: navigate });
    if (ok) result.sent += shellSubs.length;
    else result.errors.push("shell broadcast failed");
  }

  for (const sub of webSubs) {
    const endpointFilter = `push_subscriptions?endpoint=eq.${encodeSupabaseFilter(sub.endpoint)}`;
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        payload,
        {
          vapidDetails: { subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey },
          TTL: Math.max(30, Math.min(86_400, Number(message.ttl) || 3600)),
        },
      );
      result.sent += 1;
      await supabaseRestFetch(endpointFilter, {
        method: "PATCH",
        body: JSON.stringify({ last_ok_at: new Date().toISOString(), fail_count: 0 }),
      }).catch(() => undefined);
    } catch (err) {
      const statusCode = typeof err === "object" && err && "statusCode" in err
        ? Number((err as { statusCode?: unknown }).statusCode)
        : 0;
      if (statusCode === 404 || statusCode === 410) {
        // 訂閱已在系統側失效（使用者刪了 PWA / 撤銷授權）——清掉這行。
        await supabaseRestFetch(endpointFilter, { method: "DELETE" }).catch(() => undefined);
      } else {
        result.errors.push(err instanceof Error ? err.message : String(err));
      }
    }
  }
  return result;
}
