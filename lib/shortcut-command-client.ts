import type { BridgeShortcutAction } from "./reality-bridge/storage";
import { bgDelay } from "./bg-timer";
import { isPersonalPushCloudActive, personalPushFetch } from "./personal-push-cloud";

export type ShortcutCommandStatus =
  | "pending"
  | "claimed"
  | "succeeded"
  | "failed"
  | "expired"
  | "cancelled";

export type ShortcutCommand = {
  id: string;
  actionId: string;
  actionName: string;
  shortcutName: string;
  deliveryMode: BridgeShortcutAction["deliveryMode"];
  arguments: Record<string, unknown>;
  resultMode: BridgeShortcutAction["resultMode"];
  status: ShortcutCommandStatus;
  result: unknown;
  error?: string;
  expiresAt: string;
  notifiedAt?: string;
  claimedAt?: string;
  completedAt?: string;
  createdAt: string;
};

export type ShortcutCommandCreateResult = {
  command: ShortcutCommand;
  /** 本機直接拉起快捷指令的票據地址（/shortcut-run?...）；前臺場景繞開系統通知用 */
  runUrl?: string;
  /** 實際使用的通道：personal=使用者自己的 Supabase；site=站點線（含個人雲回落） */
  line: "personal" | "site";
  delivered: boolean;
  deferred?: boolean;
  push?: { sent?: number; total?: number; error?: string };
  email?: { sent?: boolean; subject?: string; error?: string };
};

async function parseApiResponse<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({})) as T & { ok?: boolean; error?: string };
  if (!response.ok || data.ok === false) {
    throw new Error(data.error || `捷徑服務請求失敗（${response.status}）`);
  }
  return data;
}

const INCOMPLETE_REPLY = "捷徑服務回傳的資料不完整，請稍後再試。";

// 個人雲部署後，推送類快捷命令整條鏈路（建立/通知/認領/結果回傳）都走使用者
// 自己的 Supabase；郵件模式仍需站點的郵件服務。本表記錄本次會話裡建在個人
// 雲上的命令 ID，後續投遞與輪詢按此分流。
const personalCommandIds = new Set<string>();

/** 舊版個人閘道器沒有 shortcut-* 動作，返回「不支援的離線推送操作」；此時靜默回落站點線。 */
function isOldPersonalGateway(err: unknown): boolean {
  return err instanceof Error && (err.message.includes("不支援的離線推送操作") || err.message.includes("不支持的离线推送操作"));
}

function isAbort(err: unknown, signal?: AbortSignal): boolean {
  return signal?.aborted === true || (err instanceof DOMException && err.name === "AbortError");
}

export async function createShortcutCommand(
  action: BridgeShortcutAction,
  args: Record<string, unknown>,
  signal?: AbortSignal,
  options?: { deferDelivery?: boolean },
): Promise<ShortcutCommandCreateResult> {
  if (action.deliveryMode !== "email" && isPersonalPushCloudActive()) {
    try {
      const response = await personalPushFetch("shortcut-create", {
        method: "POST",
        body: JSON.stringify({
          actionId: action.id,
          actionName: action.name,
          shortcutName: action.shortcutName,
          arguments: args,
          resultMode: action.resultMode,
          expiresInSeconds: action.expiresInSeconds,
          deferDelivery: options?.deferDelivery === true,
        }),
        signal,
      });
      const data = await parseApiResponse<{
        ok: true;
        command: ShortcutCommand;
        runUrl?: string;
        delivered: boolean;
        deferred?: boolean;
        push?: ShortcutCommandCreateResult["push"];
      }>(response);
      if (!data.command?.id) throw new Error(INCOMPLETE_REPLY);
      personalCommandIds.add(data.command.id);
      // 閘道器返回的 run 地址是跨域的：PWA 裡直接跳會掉進應用內瀏覽器且不跟進
      // shortcuts:// 重定向。包一層站點的同源轉發路由，與通知的 navigate 同構。
      const runUrl = data.runUrl
        ? `${window.location.origin}/personal-shortcut-run?to=${encodeURIComponent(data.runUrl)}`
        : undefined;
      return { command: data.command, runUrl, line: "personal", delivered: data.delivered, deferred: data.deferred, push: data.push };
    } catch (err) {
      if (isAbort(err, signal) || !isOldPersonalGateway(err)) throw err;
      // 舊版閘道器：回落站點線，等使用者重新部署後自動切換
    }
  }
  const response = await fetch("/api/push/shortcut-commands", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      actionId: action.id,
      actionName: action.name,
      shortcutName: action.shortcutName,
      deliveryMode: action.deliveryMode,
      arguments: args,
      resultMode: action.resultMode,
      expiresInSeconds: action.expiresInSeconds,
      deferDelivery: options?.deferDelivery === true,
    }),
    signal,
  });
  const data = await parseApiResponse<{
    ok: true;
    command: ShortcutCommand;
    runUrl?: string;
    delivered: boolean;
    deferred?: boolean;
    push?: ShortcutCommandCreateResult["push"];
    email?: ShortcutCommandCreateResult["email"];
  }>(response);
  if (!data.command?.id) throw new Error(INCOMPLETE_REPLY);
  return { command: data.command, runUrl: data.runUrl, line: "site", delivered: data.delivered, deferred: data.deferred, push: data.push, email: data.email };
}

export async function deliverShortcutCommand(
  commandId: string,
  signal?: AbortSignal,
): Promise<{ delivered: boolean; push?: ShortcutCommandCreateResult["push"]; email?: ShortcutCommandCreateResult["email"] }> {
  if (personalCommandIds.has(commandId)) {
    const response = await personalPushFetch("shortcut-deliver", {
      method: "POST",
      body: JSON.stringify({ commandId }),
      signal,
    });
    const data = await parseApiResponse<{ ok: true; delivered: boolean; push?: ShortcutCommandCreateResult["push"] }>(response);
    return { delivered: data.delivered, push: data.push };
  }
  const response = await fetch("/api/push/shortcut-commands/deliver", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ commandId }),
    signal,
  });
  const data = await parseApiResponse<{
    ok: true;
    delivered: boolean;
    push?: ShortcutCommandCreateResult["push"];
    email?: ShortcutCommandCreateResult["email"];
  }>(response);
  return { delivered: data.delivered, push: data.push, email: data.email };
}

export async function waitForShortcutCommand(
  commandId: string,
  expiresAt: string,
  signal?: AbortSignal,
): Promise<ShortcutCommand> {
  const expiresMs = Date.parse(expiresAt);
  let last: ShortcutCommand | null = null;
  // 截止時間讀不懂：最多等動作能設的上限（900 秒），而且連續失敗幾次就停
  const badExpiry = !Number.isFinite(expiresMs);
  const deadline = badExpiry ? Date.now() + 900_000 : expiresMs + 5_000;
  let failures = 0;
  while (Date.now() <= deadline && !(badExpiry && failures >= 5)) {
    let response: Response;
    try {
      response = personalCommandIds.has(commandId)
        ? await personalPushFetch("shortcut-commands", { signal }, { id: commandId })
        : await fetch(`/api/push/shortcut-commands?id=${encodeURIComponent(commandId)}`, {
            credentials: "include",
            cache: "no-store",
            signal,
          });
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) throw err;
      failures += 1;
      await bgDelay(1500, signal);
      continue;
    }
    if ([408, 425, 429, 500, 502, 503, 504].includes(response.status)) {
      failures += 1;
      await bgDelay(1500, signal);
      continue;
    }
    const data = await parseApiResponse<{ ok: true; command: ShortcutCommand }>(response);
    failures = 0;
    last = data.command;
    if (["succeeded", "failed", "expired", "cancelled"].includes(last.status)) return last;
    await bgDelay(1500, signal);
  }
  // 走到這裡就是等過頭了：手機沒回最後結果，照超時算
  return last ? { ...last, status: "expired" } : {
    id: commandId,
    actionId: "",
    actionName: "",
    shortcutName: "",
    deliveryMode: "push",
    arguments: {},
    resultMode: "none",
    status: "expired",
    result: null,
    expiresAt,
    createdAt: new Date().toISOString(),
  };
}

export async function loadRecentShortcutCommands(limit = 12): Promise<ShortcutCommand[]> {
  const capped = Math.max(1, Math.min(30, limit));
  const fromSite = async () => {
    const response = await fetch(`/api/push/shortcut-commands?limit=${capped}`, {
      credentials: "include",
      cache: "no-store",
    });
    const data = await parseApiResponse<{ ok: true; commands: ShortcutCommand[] }>(response);
    if (!Array.isArray(data.commands)) throw new Error(INCOMPLETE_REPLY);
    return data.commands;
  };
  if (!isPersonalPushCloudActive()) return fromSite();
  // 個人雲啟用後推送命令在使用者庫、郵件命令仍在站點庫，合併展示最近記錄。
  const [personal, site] = await Promise.all([
    personalPushFetch("shortcut-commands", {}, { limit: String(capped) })
      .then(response => parseApiResponse<{ ok: true; commands: ShortcutCommand[] }>(response))
      .then(data => data.commands)
      .catch(() => null),
    fromSite().catch(() => null),
  ]);
  // 兩邊都讀不到不能當成「沒有記錄」
  if (!personal && !site) throw new Error("讀取捷徑記錄失敗，請檢查網路後再試。");
  const seen = new Set<string>();
  return [...(personal ?? []), ...(site ?? [])]
    .filter(command => !command.id || (!seen.has(command.id) && Boolean(seen.add(command.id))))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, capped);
}
