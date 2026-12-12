// 應用市場圖示資產：從「base64 塞 custom_app_market_apps 行」遷到 Storage 公開桶。
// 瀏覽器直連桶的公共 URL 拉圖示，函式與 PostgREST 不再背圖示位元組，應用詳情行
// 隨之瘦身。桶複用應用包所在的 custom-app-market-packages（該桶本就是 public，
// 免去自部署使用者建新桶），路徑字首 icons/ 隔離。寫入走釋出路徑的轉存 +
// icon 路由的惰性遷移，兩邊共用這裡的上傳工具。
import nodeCrypto from "crypto";

import { getSupabaseServerConfig } from "./supabase-rest";

const CUSTOM_APP_PACKAGE_BUCKET = "custom-app-market-packages";

function iconExtension(mime: string): string {
  if (/png/i.test(mime)) return "png";
  if (/webp/i.test(mime)) return "webp";
  if (/gif/i.test(mime)) return "gif";
  if (/svg/i.test(mime)) return "svg";
  return "jpg";
}

/** 解析 data:image/... 圖示；非法或超限返回 null（上限與圖示欄位一致）。 */
export function decodeIconDataUrl(value: string): { mime: string; bytes: Buffer } | null {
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
    if (bytes.length === 0 || bytes.length > 2 * 1024 * 1024) return null;
    return { mime, bytes };
  } catch {
    return null;
  }
}

/**
 * 把 base64 圖示轉存到公開桶，返回公共 URL；任何失敗返回 null（呼叫方回落到
 * 原 base64，絕不能因轉存失敗丟圖示）。路徑帶內容雜湊：圖示變更得到新 URL，
 * 舊 URL 可長期 immutable 快取。
 */
export async function uploadAppIconToStorage(appRowId: string, iconDataUrl: string): Promise<string | null> {
  const config = getSupabaseServerConfig();
  if (!config) return null;
  const decoded = decodeIconDataUrl(iconDataUrl);
  if (!decoded) return null;
  try {
    const hash = nodeCrypto.createHash("sha256").update(decoded.bytes).digest("hex").slice(0, 16);
    const safeId = appRowId.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
    const path = `icons/${safeId}-${hash}.${iconExtension(decoded.mime)}`;
    const res = await fetch(`${config.url}/storage/v1/object/${CUSTOM_APP_PACKAGE_BUCKET}/${path}`, {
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
    if (!res.ok) return null;
    return `${config.url}/storage/v1/object/public/${CUSTOM_APP_PACKAGE_BUCKET}/${path}`;
  } catch {
    return null;
  }
}
