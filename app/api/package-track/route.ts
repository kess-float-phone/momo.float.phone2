// app/api/package-track/route.ts — 包裹追蹤轉發：
// 客戶端把「使用者自己填的 BYOK 金鑰」隨本次請求帶來，本路由只轉發給
// Ship24 / 17TRACK 官方 API，不儲存金鑰、不儲存包裹資料。
// 不做爬蟲：台灣超商、郵局、新竹物流等都有驗證機制，只能走聚合商 API。
// 回傳一律是正規化後的快照；官方沒回事件就不編造，只回「尚未查詢到」。

import { NextRequest, NextResponse } from "next/server";
import type {
  PackageEvent,
  PackageProvider,
  PackageStatus,
  PackageTrackingSnapshot,
} from "@/lib/package-storage";

export const maxDuration = 60;

const SHIP24_BASE = "https://api.ship24.com/public/v1";
const TRACK17_BASE = "https://api.17track.net/track/v2.4";

type Json = Record<string, unknown>;

function isRecord(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asString(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function pickString(obj: Json, keys: string[]): string | null {
  for (const k of keys) {
    const v = asString(obj[k]);
    if (v) return v;
  }
  return null;
}

/** 在任意巢狀物件裡找第一個名為 key 的陣列（用來相容官方回傳格式的欄位差異）。 */
function findArrayDeep(root: unknown, key: string, depth = 0): unknown[] | null {
  if (depth > 6 || root === null || typeof root !== "object") return null;
  if (Array.isArray(root)) {
    for (const item of root) {
      const found = findArrayDeep(item, key, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const obj = root as Json;
  if (Array.isArray(obj[key])) return obj[key] as unknown[];
  for (const v of Object.values(obj)) {
    const found = findArrayDeep(v, key, depth + 1);
    if (found) return found;
  }
  return null;
}

function findRecordDeep(root: unknown, keys: string[], depth = 0): Json | null {
  if (depth > 6 || root === null || typeof root !== "object") return null;
  if (Array.isArray(root)) {
    for (const item of root) {
      const found = findRecordDeep(item, keys, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const obj = root as Json;
  if (keys.some(k => obj[k] !== undefined)) return obj;
  for (const v of Object.values(obj)) {
    const found = findRecordDeep(v, keys, depth + 1);
    if (found) return found;
  }
  return null;
}

function normalizeEvent(raw: unknown): PackageEvent | null {
  if (!isRecord(raw)) return null;
  const description =
    pickString(raw, ["description", "status", "event", "message", "detail"]) ?? null;
  if (!description) return null;
  const time =
    pickString(raw, ["timestamp", "eventDate", "time_utc", "time_raw", "date", "time", "occurredAt"]) ??
    null;
  const location = pickString(raw, ["location", "address", "place"]) ?? null;
  // 只接受看起來像日期的字串，避免把狀態碼誤當時間
  const parsedTime = time && !Number.isNaN(Date.parse(time)) ? new Date(time).toISOString() : null;
  return { time: parsedTime, description, location };
}

function collectEvents(root: unknown): PackageEvent[] {
  const rawEvents = findArrayDeep(root, "events") ?? [];
  const events: PackageEvent[] = [];
  for (const raw of rawEvents) {
    const ev = normalizeEvent(raw);
    if (ev) events.push(ev);
  }
  // 新 → 舊；沒有時間的放最後
  events.sort((a, b) => {
    if (!a.time && !b.time) return 0;
    if (!a.time) return 1;
    if (!b.time) return -1;
    return b.time.localeCompare(a.time);
  });
  return events;
}

// ── Ship24 ────────────────────────────────────────────────────────────────

const SHIP24_MILESTONE_MAP: Record<string, PackageStatus> = {
  pending: "pending",
  info_received: "pending",
  in_transit: "in_transit",
  out_for_delivery: "out_for_delivery",
  delivered: "delivered",
  available_for_pickup: "pickup",
  exception: "exception",
  failed_attempt: "exception",
  expired: "expired",
};

function ship24Status(raw: string | null, events: PackageEvent[]): PackageStatus {
  if (!raw) return events.length > 0 ? "in_transit" : "unknown";
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return SHIP24_MILESTONE_MAP[key] ?? "unknown";
}

async function trackViaShip24(
  trackingNumber: string,
  apiKey: string,
): Promise<PackageTrackingSnapshot> {
  const checkedAt = new Date().toISOString();
  let res: Response;
  try {
    res = await fetch(`${SHIP24_BASE}/trackers/track`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ trackingNumber }),
      signal: AbortSignal.timeout(55000),
    });
  } catch {
    throw new Error("連不到 Ship24 伺服器，請檢查網路後再試一次。");
  }
  const payload = (await res.json().catch(() => null)) as unknown;
  if (res.status === 401) {
    throw new Error("Ship24 金鑰無效，請檢查設定裡的金鑰是否正確（到 Ship24 官網重新複製）。");
  }
  if (res.status === 402 || res.status === 403) {
    throw new Error("Ship24 額度不足或目前方案不支援此查詢（免費版每月 10 件）。");
  }
  if (res.status === 429) {
    throw new Error("查詢太頻繁，請稍後再試一次。");
  }
  if (!res.ok) {
    const msg = isRecord(payload) ? asString(payload.message) ?? asString(payload.error) : null;
    throw new Error(msg ? `Ship24 查詢失敗：${msg}` : `Ship24 查詢失敗（HTTP ${res.status}）。`);
  }
  const data = isRecord(payload) ? (payload.data as unknown) : null;
  const events = collectEvents(data);
  const info = findRecordDeep(data, ["statusMilestone", "milestone", "statusCode"]) ?? {};
  const milestone = pickString(info, ["statusMilestone", "milestone"]);
  const courier =
    pickString(info, ["courierName"]) ??
    pickString(findRecordDeep(data, ["courierCode"]) ?? {}, ["courierCode"]);
  const status = ship24Status(milestone, events);
  return {
    provider: "ship24",
    trackingNumber,
    status,
    courierName: courier,
    latestEvent: events[0] ?? null,
    events,
    checkedAt,
    error: null,
  };
}

// ── 17TRACK v2.4 ──────────────────────────────────────────────────────────

const TRACK17_STATUS_MAP: Record<string, PackageStatus> = {
  notfound: "not_found",
  intransit: "in_transit",
  expired: "expired",
  delivered: "delivered",
  pickup: "pickup",
  undelivered: "exception",
  exception: "exception",
  "in transit": "in_transit",
  "not found": "not_found",
};

function track17Status(raw: string | null): PackageStatus {
  if (!raw) return "unknown";
  return TRACK17_STATUS_MAP[raw.trim().toLowerCase()] ?? "unknown";
}

async function post17Track(
  path: string,
  apiKey: string,
  body: unknown,
  timeoutMs: number,
): Promise<Json> {
  const res = await fetch(`${TRACK17_BASE}${path}`, {
    method: "POST",
    headers: { "17token": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const payload = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    throw new Error(`17TRACK 查詢失敗（HTTP ${res.status}），請稍後再試。`);
  }
  if (!isRecord(payload)) throw new Error("17TRACK 回傳格式無法解析，請稍後再試。");
  const code = typeof payload.code === "number" ? payload.code : null;
  if (code !== null && code !== 0) {
    const msg = asString(payload.message) ?? `錯誤代碼 ${code}`;
    if (code === -180100 || /token|auth|key/i.test(msg)) {
      throw new Error("17TRACK 金鑰無效，請檢查設定裡的金鑰是否正確。");
    }
    throw new Error(`17TRACK 查詢失敗：${msg}`);
  }
  return payload;
}

async function trackVia17Track(
  trackingNumber: string,
  apiKey: string,
): Promise<PackageTrackingSnapshot> {
  const checkedAt = new Date().toISOString();
  try {
    // 步驟一：註冊單號（已註冊過會直接回 accepted，不重複扣額度判斷由官方處理）
    const reg = await post17Track("/register", apiKey, [{ number: trackingNumber }], 20000);
    const regData = isRecord(reg.data) ? reg.data : null;
    const rejected = Array.isArray(regData?.rejected) ? (regData!.rejected as unknown[]) : [];
    if (rejected.length > 0) {
      const first = isRecord(rejected[0]) ? rejected[0] : null;
      const firstError = first && isRecord(first.error) ? first.error : null;
      const errMsg = (firstError ? asString(firstError.message) : null) ?? asString(first?.message);
      throw new Error(errMsg ? `17TRACK 無法追蹤此單號：${errMsg}` : "17TRACK 無法追蹤此單號。");
    }
    // 步驟二：取快照；若快照沒有最新事件，再用即時查詢補一次
    let info = await post17Track("/gettrackinfo", apiKey, [{ number: trackingNumber }], 20000);
    let trackInfo = extract17TrackInfo(info);
    if (!trackInfo?.latest_event && !trackInfo?.latest_status) {
      try {
        info = await post17Track("/getRealTimeTrackInfo", apiKey, [{ number: trackingNumber }], 30000);
        trackInfo = extract17TrackInfo(info) ?? trackInfo;
      } catch {
        // 即時查詢失敗不致命，沿用快照結果
      }
    }
    if (!trackInfo) {
      return {
        provider: "17track",
        trackingNumber,
        status: "unknown",
        courierName: null,
        latestEvent: null,
        events: [],
        checkedAt,
        error: null,
      };
    }
    const latestStatus = isRecord(trackInfo.latest_status)
      ? pickString(trackInfo.latest_status, ["status"])
      : null;
    const status = track17Status(latestStatus);
    const latestEvent = isRecord(trackInfo.latest_event)
      ? normalizeEvent({
          description: trackInfo.latest_event.description,
          location: trackInfo.latest_event.location,
          time_utc: trackInfo.latest_event.time_utc,
          time_raw: trackInfo.latest_event.time_raw,
        })
      : null;
    const events = collectEvents(trackInfo);
    const allEvents = latestEvent && !events.some(e => e.description === latestEvent.description && e.time === latestEvent.time)
      ? [latestEvent, ...events]
      : events;
    allEvents.sort((a, b) => {
      if (!a.time && !b.time) return 0;
      if (!a.time) return 1;
      if (!b.time) return -1;
      return b.time.localeCompare(a.time);
    });
    const courier =
      pickString(trackInfo, ["carrier"]) ??
      (isRecord(trackInfo.latest_event) ? pickString(trackInfo.latest_event, ["carrier"]) : null);
    return {
      provider: "17track",
      trackingNumber,
      status,
      courierName: courier,
      latestEvent: allEvents[0] ?? null,
      events: allEvents,
      checkedAt,
      error: null,
    };
  } catch (err) {
    if (err instanceof Error) throw err;
    throw new Error("連不到 17TRACK 伺服器，請檢查網路後再試一次。");
  }
}

function extract17TrackInfo(payload: Json): Json | null {
  const data = isRecord(payload.data) ? payload.data : null;
  if (!data) return null;
  const accepted = Array.isArray(data.accepted) ? data.accepted : [];
  const first = accepted[0];
  if (!isRecord(first)) return null;
  const trackInfo = first.track_info;
  return isRecord(trackInfo) ? trackInfo : null;
}

// ── Route ─────────────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "請求格式錯誤。" }, { status: 400 });
  }
  if (!isRecord(body)) {
    return NextResponse.json({ ok: false, error: "請求格式錯誤。" }, { status: 400 });
  }
  const provider = body.provider === "ship24" || body.provider === "17track"
    ? (body.provider as PackageProvider)
    : null;
  const trackingNumber = typeof body.trackingNumber === "string" ? body.trackingNumber.trim() : "";
  const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
  if (!provider) {
    return NextResponse.json({ ok: false, error: "未指定查詢管道。" }, { status: 400 });
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9\-_]{7,63}$/.test(trackingNumber)) {
    return NextResponse.json(
      { ok: false, error: "物流單號格式不正確（8–64 字元的英數字）。" },
      { status: 400 },
    );
  }
  if (!apiKey || apiKey.length > 200) {
    return NextResponse.json({ ok: false, error: "尚未設定 API 金鑰。" }, { status: 400 });
  }
  try {
    const snapshot =
      provider === "ship24"
        ? await trackViaShip24(trackingNumber, apiKey)
        : await trackVia17Track(trackingNumber, apiKey);
    return NextResponse.json({ ok: true, snapshot });
  } catch (err) {
    const message = err instanceof Error ? err.message : "查詢失敗，請稍後再試。";
    return NextResponse.json({ ok: false, error: message }, { status: 200 });
  }
}
