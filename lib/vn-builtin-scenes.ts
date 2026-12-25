// 漫卷內建場景：圖放在 public/art/vn，場景資料只記代號（builtin:vn/<檔名>），不寫進 IndexedDB。

const PREFIX = "builtin:";
const VN_PREFIX = "builtin:vn/";

/** 檔名 → 預設名稱（名稱會給模型引用，彼此不能重複） */
const NAMES: Record<string, string> = {
  cafe: "咖啡廳",
  classroom: "教室",
  "rainy-street": "雨後小街",
  platform: "月台",
  seaside: "海邊",
  rooftop: "夜晚天台",
  "morning-bedroom": "早晨臥室",
  "evening-living-room": "傍晚客廳",
  "night-room": "夜晚臥室",
  "old-courtyard": "白牆院子",
  "old-dining": "明亮餐廳",
  "old-kitchen": "明亮廚房",
  "old-courtyard-wood": "老宅院子",
  "old-dining-wood": "老宅餐廳",
  "old-kitchen-wood": "老宅廚房",
  "sky-balcony": "天空陽台",
  "sky-living-room": "天空客廳",
  "sky-living-room-grey": "天空客廳・灰",
  "sky-bedroom": "天空臥室",
  "fleet-corridor": "艦隊走廊",
  "fleet-office": "艦隊辦公室",
  "fleet-runway": "艦隊跑道",
  cockpit: "駕駛艙",
};

export const VN_BUILTIN_SCENES = Object.entries(NAMES).map(([slug, name]) => ({
  assetId: VN_PREFIX + slug,
  name,
  thumb: `/art/vn/thumb/${slug}.webp`,
}));

const BY_ID = new Map(VN_BUILTIN_SCENES.map((scene) => [scene.assetId, scene]));

/** 是不是代號（含這一版不認得的）：是的話就不要去 IndexedDB 找或刪 */
export function isBuiltinAssetId(assetId: string): boolean {
  return assetId.startsWith(PREFIX);
}

export function getVnBuiltinScene(assetId: string) {
  return BY_ID.get(assetId);
}

/** 大圖路徑；不認得的代號回 undefined */
export function getVnBuiltinUrl(assetId: string): string | undefined {
  return BY_ID.has(assetId) ? `/art/vn/${assetId.slice(VN_PREFIX.length)}.webp` : undefined;
}

const URLS = new Set(VN_BUILTIN_SCENES.map((scene) => getVnBuiltinUrl(scene.assetId)));

export function isVnBuiltinUrl(url: string): boolean {
  return URLS.has(url);
}
