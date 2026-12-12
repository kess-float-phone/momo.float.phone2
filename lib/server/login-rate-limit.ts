// 登入暴力破解限速：只按來源 IP 做記憶體滑動窗計數,閾值放得很寬。
// 賬號本身沒有敏感資產(API 金鑰都在使用者本地),不做按賬號鎖定,避免誤傷
// 手滑輸錯的正常使用者;這道防線針對的是單 IP 大規模撞庫和啟用碼列舉。
//
// 注意這是"例項內"記憶——Netlify/Lambda 每個熱例項各有一份計數,冷啟動清零,
// 併發多例項時攻擊者可能拿到數倍配額。但持續暴破恰恰會把同一例項保持熱態,
// 配合 21 萬次 PBKDF2 的單次驗證成本,足以把線上爆破壓到不可行;
// 若將來要求嚴格全域性一致,再遷到 Supabase 計數表。

type AttemptEntry = {
  count: number;
  windowStartAt: number;
  lockedUntil: number;
};

const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 10 * 60 * 1000;
const MAX_FAILURES_PER_IP = 50;
const MAX_ENTRIES = 2000;

const attempts = new Map<string, AttemptEntry>();

function pruneIfNeeded(now: number): void {
  if (attempts.size <= MAX_ENTRIES) return;
  for (const [key, entry] of attempts) {
    if (entry.lockedUntil < now && now - entry.windowStartAt > WINDOW_MS) attempts.delete(key);
  }
}

function getEntry(key: string, now: number): AttemptEntry {
  let entry = attempts.get(key);
  if (!entry || (entry.lockedUntil < now && now - entry.windowStartAt > WINDOW_MS)) {
    entry = { count: 0, windowStartAt: now, lockedUntil: 0 };
    attempts.set(key, entry);
  }
  return entry;
}

export function getLoginClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const first = forwarded.split(",")[0]?.trim();
  return first || request.headers.get("x-real-ip")?.trim() || "unknown";
}

/** 已被鎖定時返回剩餘分鐘數,否則返回 0。 */
export function loginLockedMinutes(ip: string): number {
  const now = Date.now();
  const lockedUntil = attempts.get(`ip:${ip}`)?.lockedUntil ?? 0;
  if (lockedUntil <= now) return 0;
  return Math.max(1, Math.ceil((lockedUntil - now) / 60_000));
}

export function recordLoginFailure(ip: string): void {
  const now = Date.now();
  pruneIfNeeded(now);
  const entry = getEntry(`ip:${ip}`, now);
  entry.count += 1;
  if (entry.count >= MAX_FAILURES_PER_IP) {
    entry.lockedUntil = now + LOCK_MS;
    entry.count = 0;
    entry.windowStartAt = now;
  }
}
