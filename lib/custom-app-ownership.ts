import type { CustomAppMarketItem } from "./custom-app-market-types";
import type { InstalledCustomApp } from "./custom-app-types";

// 本機已裝應用的歸屬歸類：唯一實現，市場 UI 的"本地測試"分割槽和小坊的
// 版權護欄共用，保證兩邊永不漂移。
//
// 歸屬是"應用 × 當前賬號"的關係而非應用屬性（換賬號登入、條目易主都會改變），
// 所以除資源集市外不落本地標記，每次拿服務端資料現場歸類。
// 例外：從資源集市（GitHub 倉庫）匯入的應用在市場裡沒有任何對應條目，無從現場
// 判定，只能在安裝時落一個 resourceHubPath 標記，直接歸為 others。
// 歸類結果：
//   mine       —— 自己的工作副本：純本地創作，或與自己市場釋出關聯（含從市場裝回自己的 APP）
//   local-only —— 純本地創作，市場裡沒有對應條目
//   others     —— 別人釋出、從市場安裝的副本：不進本地測試，小坊拒絕讀取/匯出/修改
// 失敗策略（拉不到市場資料怎麼辦）由呼叫方定：UI 寬容（創作區不能被離線鎖死），
// 小坊嚴格（吐原始碼寧可等聯網確認）。

export type InstalledAppOwnership = "mine" | "local-only" | "others";

export type MarketOwnershipData = {
  /** 當前賬號名下的市場條目（mine=1） */
  myItems: CustomAppMarketItem[];
  /** 全量目錄按 appId 索引（公開目錄 + 自己名下，同 appId 取最新） */
  itemByAppId: Map<string, CustomAppMarketItem>;
};

export function buildMarketItemByAppId(...lists: CustomAppMarketItem[][]): Map<string, CustomAppMarketItem> {
  const map = new Map<string, CustomAppMarketItem>();
  for (const item of lists.flat()) {
    const existing = map.get(item.appId);
    if (!existing || new Date(item.updatedAt).getTime() > new Date(existing.updatedAt).getTime()) {
      map.set(item.appId, item);
    }
  }
  return map;
}

/** 找到本機副本對應的自己釋出的市場條目：顯式標記（marketItemId/執行時 id）優先，
    包內穩定身份（manifest.id、名字）兜底——執行時 id 每次安裝會變，兜底讓老副本也能對上號。 */
export function linkedOwnMarketItem(app: InstalledCustomApp, myItems: CustomAppMarketItem[]): CustomAppMarketItem | null {
  const norm = (value: unknown) => String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  return myItems.find(item => item.id === app.marketItemId)
    ?? myItems.find(item => item.appId === app.id)
    ?? myItems.find(item => norm(item.manifest?.id) && norm(item.manifest?.id) === norm(app.manifest?.id))
    ?? myItems.find(item => norm(item.name) === norm(app.name))
    ?? null;
}

export function classifyInstalledApp(app: InstalledCustomApp, market: MarketOwnershipData): InstalledAppOwnership {
  // 資源集市匯入的是別人的作品：本機能玩，但不進本地測試、不能再發布到應用廣場
  if (app.resourceHubPath) return "others";
  const linked = linkedOwnMarketItem(app, market.myItems);
  if (app.marketItemId) {
    // 顯式標記：指向自己的條目 → 工作副本；指向他人條目（或已失聯）→ others
    return linked && linked.id === app.marketItemId ? "mine" : "others";
  }
  // 舊版安裝沒有 marketItemId 標記：市場安裝的執行時 id 等於市場條目的 appId，按此判斷來源
  const fromMarket = market.itemByAppId.get(app.id);
  if (fromMarket) {
    return linked && linked.id === fromMarket.id ? "mine" : "others";
  }
  return "local-only";
}
