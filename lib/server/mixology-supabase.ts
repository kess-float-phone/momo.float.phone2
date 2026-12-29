/**
 * 獨家特調專用 Supabase 連線。
 *
 * 特調的資料（mixology_items / mixology_recipes / mixology_likes / mixology_saves /
 * mixology_comments 五張表，外加 mixology_item_list / mixology_recipe_list 兩個列表 RPC）
 * 已整體遷到獨立的 Supabase 專案，只認這兩個環境變數：
 *
 *   MIXOLOGY_SUPABASE_URL
 *   MIXOLOGY_SUPABASE_SERVICE_ROLE_KEY
 *
 * 這裡刻意不做任何 fallback：沒配這兩個變數就當「特調庫沒接」處理（setupRequired / 503），
 * 絕不回退到主庫的 SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY。主庫現在只剩賬號與 session
 * 那條線（getCurrentAccount，走 lib/server/supabase-rest.ts）——一旦回退，特調的讀寫會
 * 落回舊庫，和新庫對不上賬。
 */
import { encodeSupabaseFilter, formatSupabaseRestError } from "./supabase-rest";

type MixologySupabaseConfig = {
  url: string;
  key: string;
};

export type MixologyRestResult<T> =
  | { ok: true; data: T; status: number; total?: number }
  | { ok: false; error: string; status: number };

export function getMixologySupabaseConfig(): MixologySupabaseConfig | null {
  const url = (process.env.MIXOLOGY_SUPABASE_URL ?? "").trim();
  const key = (process.env.MIXOLOGY_SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!url || !key) return null;
  return { url: url.replace(/\/$/, ""), key };
}

export function mixologySupabaseHeaders(config: { key: string }): HeadersInit {
  return {
    apikey: config.key,
    Authorization: `Bearer ${config.key}`,
    "Content-Type": "application/json",
  };
}

export async function mixologyRestFetch<T>(
  path: string,
  init?: RequestInit,
): Promise<MixologyRestResult<T>> {
  const config = getMixologySupabaseConfig();
  // 字首帶 mixology_，同時保留 missing_supabase_env 子串：
  // components/mixology/mixology-hall.tsx 用它判「本地部署沒有云端後廚」
  if (!config) return { ok: false, error: "mixology_missing_supabase_env", status: 503 };

  const response = await fetch(`${config.url}/rest/v1/${path}`, {
    ...init,
    headers: {
      ...mixologySupabaseHeaders(config),
      ...(init?.headers ?? {}),
    },
    cache: "no-store",
  });
  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!response.ok) {
    const message = typeof data === "object" && data && "message" in data
      ? String((data as { message?: unknown }).message)
      : text || response.statusText;
    return { ok: false, error: message, status: response.status };
  }

  // 帶 Prefer: count=exact 時，總筆數在 Content-Range 的斜線後面
  const total = /\/(\d+)$/.exec(response.headers?.get("content-range") ?? "")?.[1];
  return { ok: true, data: data as T, status: response.status, ...(total ? { total: Number(total) } : {}) };
}

// ── 封面資產桶 ──
// 封面從「base64 塞資料庫行」遷到 Storage 公開桶：瀏覽器直連桶的公共 URL 拉圖，
// 不再經 Netlify 函式解碼轉發、也不再佔 PostgREST（詳情行隨之瘦身）。
// 寫入走釋出路徑的轉存 + cover 路由的惰性遷移，兩邊共用這裡的上傳工具。
const MIXOLOGY_ASSET_BUCKET = "mixology-assets";

function mixologyCoverExtension(mime: string): string {
  if (/png/i.test(mime)) return "png";
  if (/webp/i.test(mime)) return "webp";
  if (/gif/i.test(mime)) return "gif";
  return "jpg";
}

/** 解析 data:image/... 的 base64 封面；非法或超限返回 null。 */
export function decodeMixologyCoverDataUrl(value: string): { mime: string; bytes: Buffer } | null {
  if (!value.startsWith("data:image/")) return null;
  const comma = value.indexOf(",");
  if (comma < 0) return null;
  const meta = value.slice(5, comma);
  const payload = value.slice(comma + 1);
  const mime = meta.split(";")[0]?.trim().toLowerCase() || "image/png";
  if (!/^image\/[a-z0-9.+-]+$/i.test(mime)) return null;
  try {
    const bytes = meta.toLowerCase().includes(";base64")
      ? Buffer.from(payload, "base64")
      : Buffer.from(decodeURIComponent(payload), "utf8");
    if (bytes.length === 0 || bytes.length > 3 * 1024 * 1024) return null;
    return { mime, bytes };
  } catch {
    return null;
  }
}

async function ensureMixologyAssetBucket(config: MixologySupabaseConfig): Promise<void> {
  await fetch(`${config.url}/storage/v1/bucket`, {
    method: "POST",
    headers: mixologySupabaseHeaders(config),
    body: JSON.stringify({ id: MIXOLOGY_ASSET_BUCKET, name: MIXOLOGY_ASSET_BUCKET, public: true }),
  }).catch(() => {});
}

/**
 * 把 base64 封面轉存到公開桶，返回公共 URL；任何失敗返回 null（呼叫方回落到
 * 原 base64 路徑，絕不能因為轉存失敗丟內容）。路徑帶內容雜湊：封面變更得到新
 * URL，舊 URL 可長期 immutable 快取。
 */
export async function uploadMixologyCoverToStorage(
  type: "material" | "recipe",
  id: string,
  coverDataUrl: string,
): Promise<string | null> {
  const config = getMixologySupabaseConfig();
  if (!config) return null;
  const decoded = decodeMixologyCoverDataUrl(coverDataUrl);
  if (!decoded) return null;
  try {
    const { createHash } = await import("node:crypto");
    const hash = createHash("sha256").update(decoded.bytes).digest("hex").slice(0, 16);
    const safeId = id.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
    const path = `covers/${type}/${safeId}-${hash}.${mixologyCoverExtension(decoded.mime)}`;
    const objectUrl = `${config.url}/storage/v1/object/${MIXOLOGY_ASSET_BUCKET}/${path}`;
    const upload = async () => fetch(objectUrl, {
      method: "POST",
      headers: {
        apikey: config.key,
        Authorization: `Bearer ${config.key}`,
        "Content-Type": decoded.mime,
        "x-upsert": "true",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
      body: new Uint8Array(decoded.bytes),
    });
    let res = await upload();
    if (res.status === 400 || res.status === 404) {
      // 多半是桶還不存在（自部署首次用）：建桶後重試一次。
      await ensureMixologyAssetBucket(config);
      res = await upload();
    }
    if (!res.ok) return null;
    return `${config.url}/storage/v1/object/public/${MIXOLOGY_ASSET_BUCKET}/${path}`;
  } catch {
    return null;
  }
}

// 純字串處理，和連的是哪個庫無關，直接複用主庫那份實現，
// 順帶讓 app/api/mixology/** 只 import 這一個模組（好 grep 出漏網的主庫引用）
export { encodeSupabaseFilter as encodeMixologyFilter, formatSupabaseRestError as formatMixologyError };
