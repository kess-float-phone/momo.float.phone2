// 「不含圖片」或「只含最近幾天圖片」的備份，匯入時不能拿空白把手機上原有的圖片、音檔蓋掉。

const MEDIA_DATAURL_RE = /^data:[^;,]*;base64,/i;
/** 限制圖片天數的匯出會整個拿掉這些欄位（見 idb.ts 的 filterOldDynamicImages） */
const DROPPED_MEDIA_FIELDS = ["mediaUrl", "photoUrl", "imageGenerationMediaRef", "xiaohongshuImageAssetId"];
const IDENTITY_FIELDS = ["id", "key", "characterId", "bookId"];

type Row = Record<string, unknown>;

function isRow(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Blob);
}

function identityOf(value: unknown): string | null {
  if (!isRow(value)) return null;
  for (const field of IDENTITY_FIELDS) {
    const raw = value[field];
    if (typeof raw === "string" || typeof raw === "number") return `${field}:${raw}`;
  }
  return null;
}

/** 備份裡被拿掉的媒體改用手機上現有的；其他內容一律照備份。 */
export function keepExistingMedia(incoming: unknown, existing: unknown): unknown {
  if (incoming === "" && typeof existing === "string" && MEDIA_DATAURL_RE.test(existing)) return existing;
  if (incoming instanceof Blob) return incoming.size === 0 && existing instanceof Blob && existing.size > 0 ? existing : incoming;
  if (Array.isArray(incoming) && Array.isArray(existing)) {
    const byIdentity = new Map(existing.map((item) => [identityOf(item), item] as const));
    return incoming.map((item, index) => {
      const identity = identityOf(item);
      if (identity) return byIdentity.has(identity) ? keepExistingMedia(item, byIdentity.get(identity)) : item;
      return incoming.length === existing.length ? keepExistingMedia(item, existing[index]) : item;
    });
  }
  if (isRow(incoming) && isRow(existing)) {
    const out: Row = {};
    for (const [key, value] of Object.entries(incoming)) out[key] = keepExistingMedia(value, existing[key]);
    for (const field of DROPPED_MEDIA_FIELDS) {
      if (!(field in incoming) && typeof existing[field] === "string") out[field] = existing[field];
    }
    return out;
  }
  return incoming;
}

/** 同上，給 kv／localStorage 的 JSON 字串用；沒有媒體就原字串奉還。 */
export function keepExistingMediaInString(incoming: string, existing: string | null): string {
  if (!existing || !/data:[^;,"\\]*;base64,/i.test(existing)) return incoming;
  if (incoming === "") return keepExistingMedia(incoming, existing) as string;
  try {
    return JSON.stringify(keepExistingMedia(JSON.parse(incoming), JSON.parse(existing)));
  } catch {
    return incoming;
  }
}
