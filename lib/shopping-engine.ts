import { previewMessagesForApi, sendLLMRequest } from "./chat-engine";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "./settings-storage";
import type { CheckPhoneShoppingProduct, CheckPhoneShoppingTone } from "./checkphone-config";
import type { ApiConfig } from "./settings-types";
import type { ShoppingCatalog, ShoppingCategory, ShoppingRefreshResult, ShoppingSearchResponse } from "./shopping-types";
import type { LLMMessage } from "./llm-prompt-assembler";

export const SHOPPING_RECOMMENDATION_CATEGORIES: Array<Pick<ShoppingCategory, "id" | "title" | "subtitle">> = [
  { id: "digital", title: "數碼好物", subtitle: "小裝置、桌面裝備、智慧配件" },
  { id: "home", title: "生活家居", subtitle: "收納、香氛、餐廚與居家質感" },
  { id: "style", title: "穿搭配飾", subtitle: "服飾、包袋、鞋履和日常搭配" },
  { id: "beauty", title: "美妝個護", subtitle: "護膚、彩妝、身體護理和儀容工具" },
  { id: "food", title: "食品飲品", subtitle: "零食、咖啡、茶飲和輕食補給" },
  { id: "hobby", title: "文具興趣", subtitle: "紙品、手作、閱讀、運動和旅行小物" },
];

export const DEFAULT_SHOPPING_REFRESH_PROMPT = [
  "<shopping_refresh_instruction>",
  "你正在為一個獨立購物 App 生成首頁分類推薦商品流。",
  "",
  "要求：",
  "- 只生成可以瀏覽和購買的首頁推薦商品，不要生成最近瀏覽、收藏、購物車或訂單。",
  "- 不要寫角色、人設、記憶、劇情或旁白。",
  "- 必須按以下 6 個分類推薦，每個分類 5 到 7 條商品：",
  ...SHOPPING_RECOMMENDATION_CATEGORIES.map(category => `  - ${category.title}：${category.subtitle}`),
  "- 商品名稱、店鋪、價格、說明和詳情都要具體，像真實可購買的商品。",
  "- 全部用繁體中文輸出，不要輸出簡體中文。",
  "- 每條商品都必須有 [圖示] 欄位，[圖示] 用單個直觀、美觀、和商品強相關的 emoji 或符號。",
  "- [詳情] 寫商品本身的材質、規格、用途、質感、適用場景，不要寫推薦理由或系統解釋。",
  "",
  "輸出格式：",
  "#推薦1",
  "[分類]數碼好物",
  "[名稱]商品名稱",
  "[店鋪]店鋪名稱",
  "[價格]價格",
  "[說明]列表短說明",
  "[詳情]商品詳情文本",
  "[圖示]商品圖示",
  "",
  "#推薦2",
  "[分類]數碼好物",
  "[名稱]商品名稱",
  "[店鋪]店鋪名稱",
  "[價格]價格",
  "[說明]列表短說明",
  "[詳情]商品詳情文本",
  "[圖示]商品圖示",
  "",
  "規則：",
  "- 每條商品都必須有 [分類]，且分類名只能使用上面 6 個分類名。",
  "- 每個分類連續輸出 5 到 7 條商品，所有商品使用連續編號，例如 #推薦1、#推薦2、#推薦3。",
  "- 不要輸出 #最近瀏覽、#收藏、#購物車、#訂單；這些由使用者互動產生。",
  "- 示例欄位值都是佔位說明，實際輸出必須替換成真實商品內容。",
  "- 只輸出上述塊格式內容，不要輸出 Markdown、解釋、程式碼塊或 JSON。",
  "</shopping_refresh_instruction>",
].join("\n");

export const DEFAULT_SHOPPING_SEARCH_PROMPT = [
  "<shopping_search_instruction>",
  "你正在為一個獨立購物 App 的搜尋詞“{{query}}”生成搜尋結果商品流。",
  "",
  "要求：",
  "- 只生成與搜尋詞“{{query}}”高度相關、可以瀏覽和購買的商品。",
  "- 不要生成首頁分類推薦、最近瀏覽、收藏、購物車或訂單。",
  "- 不要寫角色、人設、記憶、劇情或旁白。",
  "- 商品要覆蓋不同價位、不同風格和不同使用場景，但都必須圍繞搜尋詞。",
  "- 商品名稱、店鋪、價格、說明和詳情都要具體，像真實可購買的商品。",
  "- 全部用繁體中文輸出，不要輸出簡體中文。",
  "- 每條商品都必須有 [圖示] 欄位，[圖示] 用單個直觀、美觀、和商品強相關的 emoji 或符號。",
  "- [詳情] 寫商品本身的材質、規格、用途、質感、適用場景，不要寫推薦理由或系統解釋。",
  "",
  "輸出格式：",
  "#搜尋結果1",
  "[名稱]商品名稱",
  "[店鋪]店鋪名稱",
  "[價格]價格",
  "[說明]列表短說明",
  "[詳情]商品詳情文本",
  "[圖示]商品圖示",
  "",
  "#搜尋結果2",
  "[名稱]商品名稱",
  "[店鋪]店鋪名稱",
  "[價格]價格",
  "[說明]列表短說明",
  "[詳情]商品詳情文本",
  "[圖示]商品圖示",
  "",
  "規則：",
  "- 生成 12 到 18 條搜尋結果。",
  "- 所有商品使用連續編號，例如 #搜尋結果1、#搜尋結果2、#搜尋結果3。",
  "- 不要輸出 #推薦、#最近瀏覽、#收藏、#購物車、#訂單；這些由其他功能或使用者互動產生。",
  "- 示例欄位值都是佔位說明，實際輸出必須替換成真實商品內容。",
  "- 只輸出上述塊格式內容，不要輸出 Markdown、解釋、程式碼塊或 JSON。",
  "</shopping_search_instruction>",
].join("\n");

type ParsedRecommendationBlock = {
  order: number;
  fields: Record<string, string>;
};

function resolveShoppingApiConfig(): ApiConfig | null {
  const configs = loadApiConfigs();
  // 讀「各 App 的 API › 購物」；沒設時就是全域預設（與原本相同）。
  const apiConfigId = resolveBinding(loadBindingConfig(), undefined, "shopping").apiConfigId;
  if (apiConfigId) {
    return configs.find(config => config.id === apiConfigId) ?? null;
  }
  return configs[0] ?? null;
}

function cleanText(value: unknown, maxLength: number): string {
  return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, maxLength);
}

function hashString(value: string): string {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash.toString(36);
}

function deriveTone(index: number): CheckPhoneShoppingTone {
  const tones: CheckPhoneShoppingTone[] = ["ivory", "mist", "blush", "graphite"];
  return tones[index % tones.length];
}

function stripJsonWrapperNoise(text: string): string {
  return text
    .replace(/^\s*```(?:json|text|markdown)?/i, "")
    .replace(/```\s*$/i, "")
    .trim();
}

// LLM 有時會回簡體中文輸出（#推荐、[分类] 等），解析前先把區塊標題、
// 欄位標籤與分類名正規化為繁體，否則 extractProductBlocks 會一個塊都抓不到。
// 只替換解析用的固定詞彙，避免大範圍改寫商品描述文字。
const SIMPLIFIED_TO_TRADITIONAL: Array<[string, string]> = [
  ["搜寻结果", "搜尋結果"],
  ["搜索结果", "搜尋結果"],
  ["搜寻", "搜尋"],
  ["搜索", "搜尋"],
  ["推荐", "推薦"],
  ["分类", "分類"],
  ["名称", "名稱"],
  ["店铺", "店鋪"],
  ["价格", "價格"],
  ["说明", "說明"],
  ["详情", "詳情"],
  ["图示", "圖示"],
  ["图标", "圖示"],
  ["数码", "數碼"],
  ["穿搭配饰", "穿搭配飾"],
  ["美妆个护", "美妝個護"],
  ["食品饮品", "食品飲品"],
  ["文具兴趣", "文具興趣"],
];

function normalizeSimplifiedOutput(text: string): string {
  let normalized = text;
  for (const [simplified, traditional] of SIMPLIFIED_TO_TRADITIONAL) {
    normalized = normalized.split(simplified).join(traditional);
  }
  return normalized;
}

// [圖示] 缺失時按分類補預設 emoji，商品不應只因缺圖示就被丟棄。
const DEFAULT_CATEGORY_ICONS: Record<string, string> = {
  digital: "📱",
  home: "🏠",
  style: "👗",
  beauty: "💄",
  food: "🍜",
  hobby: "✏️",
};

const FALLBACK_PREVIEW_ICON = "🛍️";

function resolvePreviewIcon(fields: Record<string, string>, categoryId?: string): string {
  return cleanText(fields["圖示"], 8)
    || (categoryId ? DEFAULT_CATEGORY_ICONS[categoryId] : undefined)
    || FALLBACK_PREVIEW_ICON;
}

function parseTaggedFields(source: string): Record<string, string> {
  const fields: Record<string, string> = {};
  let activeKey = "";
  const lines = source.replace(/\r/g, "").split("\n");

  for (const line of lines) {
    const match = line.match(/^\s*\[([^\]]+)\]\s*(.*)$/);
    if (match) {
      activeKey = match[1].trim();
      fields[activeKey] = match[2].trim();
      continue;
    }
    if (activeKey && line.trim()) {
      fields[activeKey] = `${fields[activeKey]}\n${line.trim()}`.trim();
    }
  }

  return fields;
}

function extractProductBlocks(rawOutput: string, labels: string[]): ParsedRecommendationBlock[] {
  const source = normalizeSimplifiedOutput(stripJsonWrapperNoise(rawOutput));
  const labelPattern = labels.map(label => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const matches = [...source.matchAll(new RegExp(`^#\\s*(?:${labelPattern})(\\d+)\\s*$`, "gm"))];
  const allHeadings = [...source.matchAll(/^#\s*\S.*$/gm)];
  return matches.map((current, index) => {
    const start = (current.index ?? 0) + current[0].length;
    const next = allHeadings.find((match) => (match.index ?? 0) > (current.index ?? 0));
    const end = next?.index ?? source.length;
    return {
      order: Number(current[1]) || index + 1,
      fields: parseTaggedFields(source.slice(start, end).trim()),
    };
  });
}

function resolveCategory(value: string): Pick<ShoppingCategory, "id" | "title" | "subtitle"> {
  const normalized = cleanText(value, 80);
  return (
    SHOPPING_RECOMMENDATION_CATEGORIES.find(category => category.title === normalized) ??
    SHOPPING_RECOMMENDATION_CATEGORIES[0]
  );
}

function parseProduct(block: ParsedRecommendationBlock, index: number): { category: Pick<ShoppingCategory, "id" | "title" | "subtitle">; product: CheckPhoneShoppingProduct | null } {
  const fields = block.fields;
  const category = resolveCategory(fields["分類"]);
  const title = cleanText(fields["名稱"], 200);
  const merchantLabel = cleanText(fields["店鋪"], 120);
  const priceLabel = cleanText(fields["價格"], 80);
  const subtitle = cleanText(fields["說明"] || fields["詳情"] || fields["名稱"], 400);
  const detail = cleanText(fields["詳情"] || subtitle, 1200);
  const previewIcon = resolvePreviewIcon(fields, category.id);

  if (!title || !merchantLabel || !priceLabel || !subtitle || !detail) {
    return { category, product: null };
  }

  const signature = `${category.title}|${title}|${merchantLabel}|${priceLabel}|${previewIcon}`;
  return {
    category,
    product: {
      id: `rec_${hashString(signature)}`,
      title,
      merchantLabel,
      priceLabel,
      tagLabel: category.title,
      subtitle,
      detail,
      previewIcon,
      tone: deriveTone(index),
    },
  };
}

function parseSearchProduct(block: ParsedRecommendationBlock, query: string, index: number): CheckPhoneShoppingProduct | null {
  const fields = block.fields;
  const title = cleanText(fields["名稱"], 200);
  const merchantLabel = cleanText(fields["店鋪"], 120);
  const priceLabel = cleanText(fields["價格"], 80);
  const subtitle = cleanText(fields["說明"] || fields["詳情"] || fields["名稱"], 400);
  const detail = cleanText(fields["詳情"] || subtitle, 1200);
  const searchCategory = fields["分類"] ? resolveCategory(fields["分類"]) : null;
  const previewIcon = resolvePreviewIcon(fields, searchCategory?.id);
  const tagLabel = cleanText(fields["分類"], 80) || `搜尋：${query}`;

  if (!title || !merchantLabel || !priceLabel || !subtitle || !detail) {
    return null;
  }

  const signature = `${query}|${title}|${merchantLabel}|${priceLabel}|${previewIcon}`;
  return {
    id: `search_${hashString(signature)}`,
    title,
    merchantLabel,
    priceLabel,
    tagLabel,
    subtitle,
    detail,
    previewIcon,
    tone: deriveTone(index),
  };
}

function parseShoppingCatalog(rawOutput: string): ShoppingCatalog | null {
  const grouped = new Map<string, ShoppingCategory>();
  for (const category of SHOPPING_RECOMMENDATION_CATEGORIES) {
    grouped.set(category.id, { ...category, items: [] });
  }

  const products = extractProductBlocks(rawOutput, ["推薦"])
    .sort((a, b) => a.order - b.order)
    .map(parseProduct)
    .filter((entry): entry is { category: Pick<ShoppingCategory, "id" | "title" | "subtitle">; product: CheckPhoneShoppingProduct } => Boolean(entry.product));

  for (const { category, product } of products) {
    const group = grouped.get(category.id) ?? { ...category, items: [] };
    if (!group.items.some(item => item.id === product.id)) {
      group.items.push(product);
    }
    grouped.set(category.id, group);
  }

  const categories = SHOPPING_RECOMMENDATION_CATEGORIES
    .map(category => grouped.get(category.id))
    .filter((category): category is ShoppingCategory => Boolean(category && category.items.length > 0));

  const recommendations = categories.flatMap(category => category.items);
  return recommendations.length > 0 ? { categories, recommendations } : null;
}

function parseShoppingSearchResult(rawOutput: string, query: string): CheckPhoneShoppingProduct[] {
  const seen = new Set<string>();
  const results: CheckPhoneShoppingProduct[] = [];
  const products = extractProductBlocks(rawOutput, ["搜尋結果", "推薦"])
    .sort((a, b) => a.order - b.order)
    .map((block, index) => parseSearchProduct(block, query, index))
    .filter((item): item is CheckPhoneShoppingProduct => Boolean(item));

  for (const product of products) {
    if (seen.has(product.id)) continue;
    seen.add(product.id);
    results.push(product);
  }

  return results;
}

function applySearchPromptTemplate(prompt: string, query: string): string {
  const template = prompt || DEFAULT_SHOPPING_SEARCH_PROMPT;
  const filled = template
    .replaceAll("{{query}}", query)
    .replaceAll("{{搜尋詞}}", query)
    .replaceAll("{{keyword}}", query);
  return filled.includes(query)
    ? filled
    : `${filled}\n\n當前搜尋詞：${query}`;
}

export async function generateShoppingCatalog(refreshPrompt: string): Promise<ShoppingRefreshResult> {
  const apiConfig = resolveShoppingApiConfig();
  if (!apiConfig) {
    return { catalog: null, error: "未找到可用的 API 配置", rawOutput: "" };
  }

  try {
    const rawOutput = await sendLLMRequest(
      apiConfig,
      null,
      [{ role: "user", content: refreshPrompt || DEFAULT_SHOPPING_REFRESH_PROMPT }],
      [],
      { characterName: "購物App" },
      { skipOutputRegex: true, appId: "shopping" },
    );

    if (!rawOutput.trim()) {
      return { catalog: null, error: "LLM 返回為空", rawOutput };
    }

    const catalog = parseShoppingCatalog(rawOutput);
    if (!catalog) {
      return { catalog: null, error: "未找到有效的分類推薦商品塊", rawOutput };
    }

    return { catalog, rawOutput };
  } catch (error) {
    return {
      catalog: null,
      error: error instanceof Error ? error.message : "生成失敗",
      rawOutput: "",
    };
  }
}

export async function generateShoppingSearchResults(query: string, searchPrompt: string): Promise<ShoppingSearchResponse> {
  const normalizedQuery = cleanText(query, 80);
  if (!normalizedQuery) {
    return { result: null, error: "請輸入搜尋詞", rawOutput: "" };
  }

  const apiConfig = resolveShoppingApiConfig();
  if (!apiConfig) {
    return { result: null, error: "未找到可用的 API 配置", rawOutput: "" };
  }

  try {
    const rawOutput = await sendLLMRequest(
      apiConfig,
      null,
      [{ role: "user", content: applySearchPromptTemplate(searchPrompt, normalizedQuery) }],
      [],
      { characterName: "購物App" },
      { skipOutputRegex: true, appId: "shopping_search" },
    );

    if (!rawOutput.trim()) {
      return { result: null, error: "LLM 返回為空", rawOutput };
    }

    const items = parseShoppingSearchResult(rawOutput, normalizedQuery);
    if (items.length === 0) {
      return { result: null, error: "未找到有效的搜尋結果商品塊", rawOutput };
    }

    return {
      result: {
        query: normalizedQuery,
        items,
        generatedAt: new Date().toISOString(),
      },
      rawOutput,
    };
  } catch (error) {
    return {
      result: null,
      error: error instanceof Error ? error.message : "搜尋失敗",
      rawOutput: "",
    };
  }
}

export async function previewShoppingPromptPayload(
  mode: "catalog" | "search",
  params?: { query?: string; refreshPrompt?: string; searchPrompt?: string },
): Promise<{ messages: LLMMessage[]; characterName: string; model: string; presetName: string }> {
  const apiConfig = resolveShoppingApiConfig();
  if (!apiConfig) throw new Error("未找到可用的 API 配置");
  const prompt = mode === "search"
    ? applySearchPromptTemplate(params?.searchPrompt || DEFAULT_SHOPPING_SEARCH_PROMPT, params?.query?.trim() || "禮物")
    : (params?.refreshPrompt || DEFAULT_SHOPPING_REFRESH_PROMPT);
  const messages = [{ role: "user" as const, content: prompt, _debugMeta: { marker: mode === "search" ? "shopping_search" : "shopping_catalog" } }];
  return {
    messages: previewMessagesForApi(apiConfig, null, messages),
    characterName: mode === "search" ? "購物搜尋" : "購物App",
    model: apiConfig.defaultModel,
    presetName: "(無預設)",
  };
}
