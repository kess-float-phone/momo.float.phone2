// 商品沒有自己的照片：照分類配一張商品情境圖，再用裁切位置做變化。只影響畫面，不寫回商品資料。
import { SHOPPING_RECOMMENDATION_CATEGORIES } from "@/lib/shopping-engine";
import type { ShoppingCategory, ShoppingProduct } from "@/lib/shopping-types";

export type ShoppingArtKey = "beauty" | "digital" | "fashion" | "food" | "home" | "stationery";
export type ShoppingArt = { key: ShoppingArtKey; variant: number };
export type ShoppingArtCrop = { x: number; y: number; zoom: number; flip?: boolean };

type ArtSubject = Pick<ShoppingProduct, "title" | "merchantLabel"> & Partial<Pick<ShoppingProduct, "id" | "tagLabel" | "subtitle" | "previewIcon">>;

const ART_BY_CATEGORY_ID: Record<string, ShoppingArtKey> = {
  digital: "digital", home: "home", style: "fashion", beauty: "beauty", food: "food", hobby: "stationery",
};

// 同分時取前面的；對不到任何一個就用生活家居。
const ART_WORDS: Array<[ShoppingArtKey, RegExp]> = [
  ["food", /蛋糕|餅|巧克力|糖|堅果|果乾|果醬|麵包|可頌|塔|咖啡豆|咖啡粉|掛耳|濾掛|茶葉|茶包|紅茶|綠茶|烏龍|果汁|飲料|氣泡水|牛奶|零食|泡麵|拉麵|麵條|米|湯|醬|蜂蜜|水果|冰淇淋|布丁|酒|🍰|🍪|🍫|🍵|☕|🍜|🍞|🥐|🍓|🍯|🥤|🧃|🍷/gu],
  ["beauty", /香水|精華|乳液|乳霜|面霜|化妝水|唇|口紅|腮紅|粉底|粉餅|眼影|眉筆|睫毛|美甲|指甲|洗面|潔面|卸妝|洗髮|護髮|沐浴|護手|面膜|防曬|刮鬍|牙刷|香皂|身體乳|💄|🧴|💅|🧼|🪞|🌸/gu],
  ["digital", /耳機|手機|充電|行動電源|傳輸線|鍵盤|滑鼠|螢幕|喇叭|音箱|相機|鏡頭|平板|筆電|電腦|智慧|藍牙|無線|投影|耳麥|記憶卡|隨身碟|支架|擴充|🎧|📱|💻|⌨|🖱|📷|🔋|🔌|⌚|🎮/gu],
  ["fashion", /圍巾|絲巾|披肩|外套|大衣|風衣|毛衣|針織|襯衫|上衣|洋裝|裙|褲|襪|鞋|靴|帽|手套|包包|背包|提包|托特|斜背|皮夾|錢包|皮帶|領帶|項鍊|耳環|耳針|手鍊|戒指|手環|手錶|腕錶|眼鏡|墨鏡|髮夾|髮帶|髮圈|睡衣|🧣|👗|👕|👖|🧥|👜|👟|👠|🧢|🕶|💍|🧤|👔|🎒/gu],
  ["stationery", /筆記|手帳|日記本|書|鋼筆|原子筆|鉛筆|毛筆|墨水|紙膠帶|貼紙|信紙|信封|明信片|便利貼|印章|畫筆|畫冊|顏料|色鉛筆|拼圖|模型|手作|編織|毛線|瑜珈|露營|旅行|桌遊|膠卷|底片|📓|📔|📚|✒|🖋|✏|🎨|🧶|🧩|📖|✉/gu],
  ["home", /杯|壺|碗|盤|餐具|鍋|濾杯|蠟燭|擴香|香氛|薰香|燈|毯|抱枕|枕頭|棉被|床|花瓶|花器|收納|椅|桌|櫃|立鏡|毛巾|地墊|地毯|窗簾|植栽|盆栽|砧板|時鐘|🏺|🕯|💡|🪴|🛋|🛏|🧺|🍽|🫖/gu],
];

// 每張圖的裁切：第一個是完整構圖，其他改焦點、遠近和左右。
const ART_CROPS: Record<ShoppingArtKey, ShoppingArtCrop[]> = {
  home: [{ x: 50, y: 58, zoom: 1 }, { x: 78, y: 88, zoom: 1.7 }, { x: 72, y: 26, zoom: 1.45, flip: true }, { x: 10, y: 70, zoom: 1.5 }, { x: 50, y: 78, zoom: 1.12, flip: true }, { x: 88, y: 18, zoom: 1.75 }],
  digital: [{ x: 50, y: 88, zoom: 1.03 }, { x: 28, y: 48, zoom: 1.45, flip: true }, { x: 92, y: 88, zoom: 1.75 }, { x: 50, y: 40, zoom: 1.15, flip: true }, { x: 78, y: 30, zoom: 1.5 }, { x: 60, y: 96, zoom: 1.3 }],
  fashion: [{ x: 50, y: 48, zoom: 1 }, { x: 62, y: 42, zoom: 1.6 }, { x: 40, y: 70, zoom: 1.15, flip: true }, { x: 100, y: 78, zoom: 1.75 }, { x: 0, y: 92, zoom: 1.6, flip: true }, { x: 84, y: 8, zoom: 1.4 }],
  food: [{ x: 50, y: 62, zoom: 1 }, { x: 100, y: 4, zoom: 1.7 }, { x: 34, y: 70, zoom: 1.6, flip: true }, { x: 60, y: 30, zoom: 1.15, flip: true }, { x: 20, y: 80, zoom: 1.35 }, { x: 82, y: 22, zoom: 1.35, flip: true }],
  beauty: [{ x: 50, y: 62, zoom: 1 }, { x: 24, y: 30, zoom: 1.55 }, { x: 70, y: 86, zoom: 1.6, flip: true }, { x: 50, y: 60, zoom: 1.15, flip: true }, { x: 0, y: 100, zoom: 1.5 }, { x: 40, y: 20, zoom: 1.3, flip: true }],
  stationery: [{ x: 50, y: 48, zoom: 1 }, { x: 60, y: 62, zoom: 1.6 }, { x: 92, y: 8, zoom: 1.6, flip: true }, { x: 40, y: 60, zoom: 1.15, flip: true }, { x: 10, y: 84, zoom: 1.45 }, { x: 70, y: 30, zoom: 1.35 }],
};

function artHash(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  return hash;
}

function countWords(text: string | undefined, words: RegExp): number {
  return text?.match(words)?.length ?? 0;
}

/** 有分類就用分類，沒有就從品名、說明和圖示挑最接近的。 */
export function resolveShoppingArtKey(product: ArtSubject): ShoppingArtKey {
  const category = SHOPPING_RECOMMENDATION_CATEGORIES.find(item => item.title === product.tagLabel);
  if (category) return ART_BY_CATEGORY_ID[category.id] ?? "home";
  let best: ShoppingArtKey = "home";
  let bestScore = 0;
  for (const [key, words] of ART_WORDS) {
    const score = countWords(product.title, words) * 3 + countWords(product.previewIcon, words) * 2 + countWords(product.subtitle, words);
    if (score > bestScore) {
      best = key;
      bestScore = score;
    }
  }
  return best;
}

const signature = (product: ArtSubject) => `${product.title}|${product.merchantLabel}`;

/** 商城裡的商品依序輪流換裁切，相鄰的同類商品不會長一樣。收藏、購物車、訂單用同一份對照，圖才會一致。 */
export function buildShoppingArtIndex(categories: ShoppingCategory[], products: ShoppingProduct[]): Map<string, ShoppingArt> {
  const index = new Map<string, ShoppingArt>();
  const used: Partial<Record<ShoppingArtKey, number>> = {};
  const categoryOf = new Map(categories.flatMap(category => category.items.map(item => [item.id, category.id] as const)));
  for (const product of products) {
    if (index.has(product.id)) continue;
    const key = ART_BY_CATEGORY_ID[categoryOf.get(product.id) ?? ""] ?? resolveShoppingArtKey(product);
    const order = used[key] ?? 0;
    used[key] = order + 1;
    const art = { key, variant: order % ART_CROPS[key].length };
    index.set(product.id, art);
    if (!index.has(signature(product))) index.set(signature(product), art);
  }
  return index;
}

export function findShoppingArt(index: Map<string, ShoppingArt>, product: ArtSubject): ShoppingArt {
  const known = index.get(product.id ?? "") ?? index.get(signature(product));
  if (known) return known;
  const key = resolveShoppingArtKey(product);
  return { key, variant: artHash(signature(product)) % ART_CROPS[key].length };
}

export function shoppingArtCrop({ key, variant }: ShoppingArt): ShoppingArtCrop {
  return ART_CROPS[key][variant] ?? ART_CROPS[key][0];
}
